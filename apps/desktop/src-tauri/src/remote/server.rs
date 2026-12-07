use std::collections::{HashMap, VecDeque};
use std::io;
use std::net::{IpAddr, SocketAddr};
use std::pin::Pin;
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::task::{Context, Poll};
use std::time::Duration;

use futures_util::stream::{SplitSink, SplitStream};
use futures_util::{SinkExt, StreamExt};
use mood_protocol::cipher::{Opener, Sealer};
use mood_protocol::envelope::{
    HandshakeMode, MAX_FRAME_BYTES, MAX_HANDSHAKE_FRAME_BYTES, close_code,
};
use mood_protocol::handshake::{
    Acceptance, HandshakeError, Hs1Payload, OpenedHs1, PublicKey, ReceivedHs1, StaticSecret,
    TransportKeys, decode, hs_error_frame, is_supported_version, random_secret,
    unsupported_version_frame,
};
use mood_protocol::{Body, Command, CommandResult, Envelope, ErrorCode, Outcome, ProtocolError};
use tokio::io::{AsyncRead, AsyncWrite, ReadBuf};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::{Mutex as AsyncMutex, mpsc, watch};
use tokio::time::{Instant, sleep_until, timeout, timeout_at};
use tokio_tungstenite::WebSocketStream;
use tokio_tungstenite::tungstenite::Message;
use tokio_tungstenite::tungstenite::protocol::frame::coding::CloseCode;
use tokio_tungstenite::tungstenite::protocol::{CloseFrame, WebSocketConfig};

use super::hub::{ConnHandle, ConnId, Outgoing, QUEUE_LEN};
use super::net::{PeerKind, peer_kind};
use super::pairing::{APPROVAL_TIMEOUT_SECS, fingerprint};
use super::{Remote, now_millis};

const HANDSHAKE_DEADLINE: Duration = Duration::from_secs(10);
const PING_EVERY: Duration = Duration::from_secs(20);
const PONG_TIMEOUT: Duration = Duration::from_secs(45);
const MAX_UNAUTHENTICATED: usize = 8;
// The HTTP upgrade, hs1 and the hello frame all fit; nothing larger is read before the phone is known.
const PRE_AUTH_BYTES: usize = 8 * 1024 + 2 * MAX_HANDSHAKE_FRAME_BYTES;
const HANDSHAKES_PER_IP: usize = 20;
const HANDSHAKE_WINDOW: Duration = Duration::from_secs(60);
const MAX_IN_FLIGHT: usize = 32;
const MAX_PER_SECOND: u32 = 20;
const MAX_NAME_CHARS: usize = 64;
const MAX_PLATFORM_CHARS: usize = 32;
const NOT_PAIRED: &str = "This phone is not paired with this computer.";

type Socket = WebSocketStream<Budgeted<TcpStream>>;

pub struct Running {
    pub port: u16,
    pub ip: IpAddr,
    stop: watch::Sender<bool>,
}

impl Running {
    pub fn stop(&self) {
        let _ = self.stop.send(true);
    }
}

#[derive(Default)]
pub struct Gate {
    unauthenticated: Arc<AtomicUsize>,
    attempts: std::sync::Mutex<HashMap<IpAddr, VecDeque<Instant>>>,
}

pub struct Permit(Arc<AtomicUsize>);

impl Drop for Permit {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::AcqRel);
    }
}

impl Gate {
    fn admit(&self, ip: IpAddr, now: Instant) -> Option<Permit> {
        {
            let mut attempts = self.attempts.lock().ok()?;
            if attempts.len() > 1024 {
                attempts.retain(|_, times| {
                    times
                        .back()
                        .is_some_and(|last| now.duration_since(*last) < HANDSHAKE_WINDOW)
                });
            }
            let times = attempts.entry(ip).or_default();
            while times
                .front()
                .is_some_and(|first| now.duration_since(*first) >= HANDSHAKE_WINDOW)
            {
                times.pop_front();
            }
            if times.len() >= HANDSHAKES_PER_IP {
                return None;
            }
            times.push_back(now);
        }
        let taken = self
            .unauthenticated
            .try_update(Ordering::AcqRel, Ordering::Acquire, |count| {
                (count < MAX_UNAUTHENTICATED).then_some(count + 1)
            });
        taken
            .ok()
            .map(|_| Permit(Arc::clone(&self.unauthenticated)))
    }
}

// Caps the bytes read from a socket until the phone has proved its key, so a stranger cannot make it allocate.
pub struct Budgeted<S> {
    inner: S,
    budget: Arc<AtomicUsize>,
}

impl<S: AsyncRead + Unpin> AsyncRead for Budgeted<S> {
    fn poll_read(
        self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        buf: &mut ReadBuf<'_>,
    ) -> Poll<io::Result<()>> {
        let this = self.get_mut();
        let budget = this.budget.load(Ordering::Acquire);
        if budget == usize::MAX {
            return Pin::new(&mut this.inner).poll_read(cx, buf);
        }
        if budget == 0 {
            return Poll::Ready(Err(io::Error::other("read limit before authentication")));
        }
        let mut scratch = vec![0u8; budget.min(buf.remaining())];
        let mut limited = ReadBuf::new(&mut scratch);
        match Pin::new(&mut this.inner).poll_read(cx, &mut limited) {
            Poll::Ready(Ok(())) => {
                let read = limited.filled().len();
                buf.put_slice(limited.filled());
                this.budget.fetch_sub(read, Ordering::AcqRel);
                Poll::Ready(Ok(()))
            }
            other => other,
        }
    }
}

impl<S: AsyncWrite + Unpin> AsyncWrite for Budgeted<S> {
    fn poll_write(
        self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        buf: &[u8],
    ) -> Poll<io::Result<usize>> {
        Pin::new(&mut self.get_mut().inner).poll_write(cx, buf)
    }

    fn poll_flush(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<io::Result<()>> {
        Pin::new(&mut self.get_mut().inner).poll_flush(cx)
    }

    fn poll_shutdown(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<io::Result<()>> {
        Pin::new(&mut self.get_mut().inner).poll_shutdown(cx)
    }
}

pub async fn start(remote: Remote, ip: IpAddr, port: u16) -> io::Result<Running> {
    let listener = TcpListener::bind(SocketAddr::new(ip, port)).await?;
    let port = listener.local_addr()?.port();
    let (stop, stopped) = watch::channel(false);
    tokio::spawn(accept_loop(remote, listener, stopped));
    Ok(Running { port, ip, stop })
}

async fn accept_loop(remote: Remote, listener: TcpListener, mut stopped: watch::Receiver<bool>) {
    loop {
        tokio::select! {
            _ = stopped.changed() => break,
            accepted = listener.accept() => {
                let Ok((stream, peer)) = accepted else { continue };
                let Some(permit) = remote.0.gate.admit(peer.ip(), Instant::now()) else {
                    drop(stream);
                    continue;
                };
                let _ = stream.set_nodelay(true);
                tokio::spawn(serve(remote.clone(), stream, peer, permit));
            }
        }
    }
}

fn close_frame(code: u16) -> Message {
    Message::Close(Some(CloseFrame {
        code: CloseCode::from(code),
        reason: "".into(),
    }))
}

async fn refuse(ws: &mut Socket, frame: Option<Vec<u8>>, code: u16) {
    if let Some(frame) = frame {
        let _ = ws
            .send(Message::text(String::from_utf8_lossy(&frame).into_owned()))
            .await;
    }
    let _ = timeout(Duration::from_secs(1), ws.send(close_frame(code))).await;
}

async fn next_data(ws: &mut Socket, deadline: Instant) -> Option<Message> {
    loop {
        match timeout_at(deadline, ws.next()).await {
            Ok(Some(Ok(Message::Ping(_) | Message::Pong(_) | Message::Frame(_)))) => continue,
            Ok(Some(Ok(message))) => return Some(message),
            _ => return None,
        }
    }
}

fn clip(text: &str, max: usize) -> String {
    let trimmed: String = text
        .trim()
        .chars()
        .filter(|char| !char.is_control())
        .take(max)
        .collect();
    if trimmed.is_empty() {
        "Phone".into()
    } else {
        trimmed
    }
}

struct NewDevice {
    name: String,
    platform: String,
    public_key: String,
}

enum Admitted {
    Known {
        device_id: String,
    },
    Pairing {
        device_id: String,
        device: NewDevice,
    },
}

// The one call into the crate's accept, so a change to its signature stays here. A fresh ephemeral key every time.
fn accept_hs1(
    opened: OpenedHs1,
    key: &StaticSecret,
    acceptance: Acceptance<'_>,
) -> Result<(Vec<u8>, TransportKeys), HandshakeError> {
    opened.accept(key, random_secret()?, acceptance)
}

async fn serve(remote: Remote, stream: TcpStream, peer: SocketAddr, permit: Permit) {
    let deadline = Instant::now() + HANDSHAKE_DEADLINE;
    let budget = Arc::new(AtomicUsize::new(PRE_AUTH_BYTES));
    let config = WebSocketConfig::default()
        .read_buffer_size(16 * 1024)
        .max_message_size(Some(MAX_FRAME_BYTES))
        .max_frame_size(Some(MAX_FRAME_BYTES));
    let budgeted = Budgeted {
        inner: stream,
        budget: Arc::clone(&budget),
    };
    let Ok(Ok(mut ws)) = timeout_at(
        deadline,
        tokio_tungstenite::accept_async_with_config(budgeted, Some(config)),
    )
    .await
    else {
        return;
    };
    let Some(key) = remote.desktop_key() else {
        refuse(
            &mut ws,
            Some(hs_error_frame(
                ErrorCode::Internal,
                "The desktop key is unavailable.",
            )),
            1011,
        )
        .await;
        return;
    };

    let Some(Message::Text(raw)) = next_data(&mut ws, deadline).await else {
        refuse(&mut ws, None, close_code::BAD_FRAME).await;
        return;
    };
    let Ok(received) = ReceivedHs1::parse(raw.as_bytes()) else {
        refuse(&mut ws, None, close_code::BAD_FRAME).await;
        return;
    };
    let version = received.protocol_version();
    if !is_supported_version(version) {
        refuse(
            &mut ws,
            Some(unsupported_version_frame(version)),
            close_code::UNSUPPORTED_VERSION,
        )
        .await;
        return;
    }

    let mut deadline = deadline;
    let (admitted, hs2, keys) = match received.mode() {
        HandshakeMode::Connect => {
            let accepted = received.open(&key, None).ok().and_then(|opened| {
                let Hs1Payload::Connect(payload) = opened.payload() else {
                    return None;
                };
                let device_id = payload.device_id.clone();
                let stored = remote.device_key(&device_id);
                let acceptance = Acceptance::Connect {
                    stored_device: stored.as_ref(),
                };
                accept_hs1(opened, &key, acceptance)
                    .ok()
                    .map(|(hs2, keys)| (device_id, hs2, keys))
            });
            let Some((device_id, hs2, keys)) = accepted else {
                refuse(
                    &mut ws,
                    Some(hs_error_frame(ErrorCode::NotFound, NOT_PAIRED)),
                    close_code::REVOKED,
                )
                .await;
                return;
            };
            (Admitted::Known { device_id }, hs2, keys)
        }
        HandshakeMode::Pair => {
            let secret = received
                .token_id()
                .and_then(|token| remote.0.pairing.redeem(token, now_millis()));
            let Some(secret) = secret else {
                let message = "This pairing code expired or was already used. Show a new one on the computer.";
                refuse(
                    &mut ws,
                    Some(hs_error_frame(ErrorCode::NotFound, message)),
                    close_code::REVOKED,
                )
                .await;
                return;
            };
            let Ok(opened) = received.open(&key, Some(&secret)) else {
                refuse(&mut ws, None, close_code::BAD_FRAME).await;
                return;
            };
            let Hs1Payload::Pair(payload) = opened.payload().clone() else {
                refuse(&mut ws, None, close_code::BAD_FRAME).await;
                return;
            };
            let device = NewDevice {
                name: clip(&payload.device_name, MAX_NAME_CHARS),
                platform: clip(&payload.platform, MAX_PLATFORM_CHARS),
                public_key: payload.device_pk.clone(),
            };
            if !remote
                .approve_pairing(&device.name, &device.platform, opened.device_public_key())
                .await
            {
                let message = "The computer did not allow this phone.";
                refuse(
                    &mut ws,
                    Some(hs_error_frame(ErrorCode::InvalidState, message)),
                    close_code::REVOKED,
                )
                .await;
                return;
            }
            deadline = Instant::now() + HANDSHAKE_DEADLINE;
            let device_id = uuid::Uuid::new_v4().to_string();
            let Ok((hs2, keys)) = accept_hs1(
                opened,
                &key,
                Acceptance::Pair {
                    device_id: &device_id,
                },
            ) else {
                refuse(&mut ws, None, close_code::BAD_FRAME).await;
                return;
            };
            (Admitted::Pairing { device_id, device }, hs2, keys)
        }
    };
    if ws
        .send(Message::text(String::from_utf8_lossy(&hs2).into_owned()))
        .await
        .is_err()
    {
        return;
    }
    let (mut sealer, mut opener) = keys.into_desktop_ciphers();

    let device_id = match &admitted {
        Admitted::Known { device_id } | Admitted::Pairing { device_id, .. } => device_id.clone(),
    };
    let Some(Message::Binary(frame)) = next_data(&mut ws, deadline).await else {
        refuse(&mut ws, None, close_code::BAD_FRAME).await;
        return;
    };
    let hello = opener
        .open(&frame)
        .ok()
        .and_then(|plain| serde_json::from_slice::<Envelope>(&plain).ok())
        .and_then(|envelope| match envelope.body {
            Body::Request {
                id,
                command:
                    Command::Hello {
                        device_id: claimed,
                        protocol_version,
                        ..
                    },
            } if claimed == device_id && protocol_version == version => Some(id),
            _ => None,
        });
    let Some(hello_id) = hello else {
        refuse(&mut ws, None, close_code::BAD_FRAME).await;
        return;
    };

    match admitted {
        Admitted::Known { .. } => {
            if remote.device_key(&device_id).is_none() {
                refuse(&mut ws, None, close_code::REVOKED).await;
                return;
            }
        }
        Admitted::Pairing { device, .. } => {
            if remote
                .add_device(
                    &device_id,
                    device.name.clone(),
                    device.platform,
                    device.public_key,
                )
                .is_err()
            {
                refuse(&mut ws, None, 1011).await;
                return;
            }
            remote.0.pairing.paired(device_id.clone(), device.name);
        }
    }

    budget.store(usize::MAX, Ordering::Release);
    drop(permit);
    let reply = Envelope::reply(
        hello_id,
        Outcome::Ok {
            result: Box::new(remote.hello_result(version)),
        },
    );
    let Ok(sealed) = sealer.seal(&serde_json::to_vec(&reply).unwrap_or_default()) else {
        return;
    };
    if ws.send(Message::binary(sealed)).await.is_err() {
        return;
    }
    run_session(
        remote,
        ws,
        sealer,
        opener,
        device_id,
        peer_kind(peer.ip()),
        version,
    )
    .await;
}

async fn run_session(
    remote: Remote,
    ws: Socket,
    sealer: Sealer,
    opener: Opener,
    device_id: String,
    peer: PeerKind,
    version: u16,
) {
    let (sink, stream) = ws.split();
    let (tx, rx) = mpsc::channel(QUEUE_LEN);
    let (close, closed) = watch::channel(None);
    let conn = remote.0.hub.next_id();
    remote.0.hub.register(
        conn,
        ConnHandle::new(device_id.clone(), peer, tx, close.clone()),
    );
    remote.connections_changed();
    remote.touch(&device_id, true);
    let last_pong = Arc::new(AtomicU64::new(now_millis()));
    let writer = tokio::spawn(write_loop(sink, sealer, rx, closed, Arc::clone(&last_pong)));
    let session = Session {
        remote: remote.clone(),
        conn,
        device_id: device_id.clone(),
        version,
        in_flight: Arc::new(AtomicUsize::new(0)),
        window: (Instant::now(), 0),
        close,
    };
    read_loop(session, stream, opener, last_pong).await;
    let _ = writer.await;
    if remote.0.hub.remove(conn) {
        remote.connections_changed();
    }
    remote.0.bridge.forget_conn(conn);
    remote.touch(&device_id, true);
    remote.connections_changed();
}

async fn write_loop(
    mut sink: SplitSink<Socket, Message>,
    mut sealer: Sealer,
    mut rx: mpsc::Receiver<Outgoing>,
    mut closed: watch::Receiver<Option<u16>>,
    last_pong: Arc<AtomicU64>,
) {
    let mut ping = tokio::time::interval_at(Instant::now() + PING_EVERY, PING_EVERY);
    let close_code = loop {
        tokio::select! {
            biased;
            changed = closed.changed() => {
                if changed.is_err() { break close_code::GOING_AWAY }
                if let Some(code) = *closed.borrow() { break code }
            }
            outgoing = rx.recv() => match outgoing {
                Some(Outgoing::Envelope(envelope)) => {
                    let Ok(json) = serde_json::to_vec(&envelope) else { continue };
                    let Ok(sealed) = sealer.seal(&json) else {
                        eprintln!("A mobile frame was too large to send and was dropped.");
                        continue;
                    };
                    if sink.send(Message::binary(sealed)).await.is_err() { return }
                }
                Some(Outgoing::Close(code)) => break code,
                None => break close_code::GOING_AWAY,
            },
            _ = ping.tick() => {
                let silent = now_millis().saturating_sub(last_pong.load(Ordering::Acquire));
                if silent > PONG_TIMEOUT.as_millis() as u64 { break close_code::TOO_SLOW }
                if sink.send(Message::Ping(Vec::new().into())).await.is_err() { return }
            }
        }
    };
    let _ = timeout(Duration::from_secs(2), sink.send(close_frame(close_code))).await;
    let _ = sink.close().await;
}

pub struct Session {
    pub remote: Remote,
    pub conn: ConnId,
    pub device_id: String,
    pub version: u16,
    pub in_flight: Arc<AtomicUsize>,
    window: (Instant, u32),
    close: watch::Sender<Option<u16>>,
}

impl Session {
    pub fn reply(&self, id: String, outcome: Outcome) {
        self.remote
            .0
            .hub
            .send(self.conn, Envelope::reply(id, outcome));
    }

    pub fn reply_ok(&self, id: String, result: CommandResult) {
        self.reply(
            id,
            Outcome::Ok {
                result: Box::new(result),
            },
        );
    }

    pub fn reply_error(&self, id: String, code: ErrorCode, message: impl Into<String>) {
        self.reply(
            id,
            Outcome::Error {
                error: ProtocolError::new(code, message),
            },
        );
    }

    fn close(&self, code: u16) {
        let _ = self.close.send(Some(code));
    }

    fn over_rate(&mut self) -> bool {
        let now = Instant::now();
        if now.duration_since(self.window.0) >= Duration::from_secs(1) {
            self.window = (now, 0);
        }
        self.window.1 += 1;
        self.window.1 > MAX_PER_SECOND || self.in_flight.load(Ordering::Acquire) >= MAX_IN_FLIGHT
    }
}

async fn read_loop(
    mut session: Session,
    mut stream: SplitStream<Socket>,
    mut opener: Opener,
    last_pong: Arc<AtomicU64>,
) {
    let mut close_wait = session.close.subscribe();
    loop {
        let message = tokio::select! {
            message = stream.next() => message,
            _ = close_wait.changed() => break,
        };
        let frame = match message {
            Some(Ok(Message::Binary(frame))) => frame,
            Some(Ok(Message::Pong(_))) => {
                last_pong.store(now_millis(), Ordering::Release);
                continue;
            }
            Some(Ok(Message::Ping(_) | Message::Frame(_))) => continue,
            Some(Ok(Message::Text(_))) => {
                session.close(close_code::BAD_FRAME);
                break;
            }
            _ => break,
        };
        last_pong.store(now_millis(), Ordering::Release);
        let Ok(plain) = opener.open(&frame) else {
            session.close(close_code::BAD_FRAME);
            break;
        };
        let Ok(value) = serde_json::from_slice::<serde_json::Value>(&plain) else {
            session.close(close_code::BAD_FRAME);
            break;
        };
        let envelope = match serde_json::from_value::<Envelope>(value.clone()) {
            Ok(envelope) => envelope,
            Err(error) => {
                if let Some(id) = value.get("id").and_then(|id| id.as_str()) {
                    session.reply_error(id.to_owned(), ErrorCode::BadRequest, error.to_string());
                }
                continue;
            }
        };
        let Body::Request { id, command } = envelope.body else {
            continue;
        };
        if envelope.protocol_version != session.version {
            session.reply_error(
                id,
                ErrorCode::UnsupportedVersion,
                "The protocol version changed mid-connection.",
            );
            continue;
        }
        if session.remote.device_key(&session.device_id).is_none() {
            session.remote.close_device(&session.device_id);
            break;
        }
        if session.over_rate() {
            session.reply_error(id, ErrorCode::RateLimited, "Too many requests; slow down.");
            continue;
        }
        session.remote.touch(&session.device_id, false);
        super::bridge::handle_request(&session, id, command).await;
    }
}

pub fn desktop_public_key(key: &StaticSecret) -> PublicKey {
    PublicKey::from(key)
}

pub fn decode_public_key(text: &str) -> Option<PublicKey> {
    decode::<32>(text).ok().map(PublicKey::from)
}

pub async fn wait_for_approval(receiver: tokio::sync::oneshot::Receiver<bool>) -> bool {
    let deadline = Instant::now() + Duration::from_secs(APPROVAL_TIMEOUT_SECS);
    tokio::select! {
        answer = receiver => answer.unwrap_or(false),
        () = sleep_until(deadline) => false,
    }
}

pub fn device_fingerprint(key: &PublicKey) -> String {
    fingerprint(key.as_bytes())
}

pub type Lifecycle = AsyncMutex<Option<Running>>;

#[cfg(test)]
mod tests {
    use super::*;
    use crate::remote::config::PairedDevice;
    use mood_protocol::handshake::{DeviceHandshake, DeviceMode, device_hs1};
    use mood_protocol::{Event, PROTOCOL_VERSION};
    use tokio_tungstenite::MaybeTlsStream;

    type Client = WebSocketStream<MaybeTlsStream<TcpStream>>;

    struct Desktop {
        remote: Remote,
        port: u16,
        key: Arc<StaticSecret>,
        _dir: tempfile::TempDir,
    }

    async fn desktop(require_confirm: bool) -> Desktop {
        let dir = tempfile::tempdir().unwrap();
        let remote = Remote::default();
        remote.load(dir.path().to_path_buf());
        remote
            .update_config(|config| {
                config.require_confirm = require_confirm;
                Ok(())
            })
            .unwrap();
        let key = Arc::new(StaticSecret::from([7; 32]));
        *remote.0.key.lock().unwrap() = Some(Arc::clone(&key));
        let running = start(remote.clone(), IpAddr::from([127, 0, 0, 1]), 0)
            .await
            .unwrap();
        let port = running.port;
        std::mem::forget(running);
        Desktop {
            remote,
            port,
            key,
            _dir: dir,
        }
    }

    async fn open_socket(port: u16) -> Client {
        let (ws, _) = tokio_tungstenite::connect_async(format!("ws://127.0.0.1:{port}/"))
            .await
            .unwrap();
        ws
    }

    fn desktop_pk(desktop: &Desktop) -> PublicKey {
        PublicKey::from(desktop.key.as_ref())
    }

    async fn send_hs1(ws: &mut Client, hs1: Vec<u8>) {
        ws.send(Message::text(String::from_utf8(hs1).unwrap()))
            .await
            .unwrap();
    }

    async fn next(ws: &mut Client) -> Option<Message> {
        loop {
            match timeout(Duration::from_secs(5), ws.next()).await.ok()?? {
                Ok(Message::Ping(_) | Message::Pong(_)) => continue,
                Ok(message) => return Some(message),
                Err(_) => return None,
            }
        }
    }

    async fn close_code_of(ws: &mut Client) -> Option<u16> {
        loop {
            match next(ws).await? {
                Message::Close(frame) => return frame.map(|frame| u16::from(frame.code)),
                _ => continue,
            }
        }
    }

    fn pair_mode(desktop: &Desktop) -> DeviceMode {
        let (token_id, pair_secret, _) = desktop.remote.0.pairing.issue(now_millis()).unwrap();
        DeviceMode::Pair {
            token_id,
            pair_secret,
            device_name: "Test phone".into(),
            platform: "node".into(),
        }
    }

    struct Phone {
        ws: Client,
        sealer: Sealer,
        opener: Opener,
        device_id: String,
    }

    async fn handshake(
        desktop: &Desktop,
        device: StaticSecret,
        mode: DeviceMode,
    ) -> Result<(Client, DeviceHandshake, String), Box<Client>> {
        let mut ws = open_socket(desktop.port).await;
        let (hs1, handshake) = device_hs1(
            &desktop_pk(desktop),
            device,
            random_secret().unwrap(),
            PROTOCOL_VERSION,
            mode,
        )
        .unwrap();
        send_hs1(&mut ws, hs1).await;
        match next(&mut ws).await {
            Some(Message::Text(hs2)) if hs2.contains("\"hs2\"") => {
                Ok((ws, handshake, hs2.to_string()))
            }
            _ => Err(Box::new(ws)),
        }
    }

    fn hello(device_id: &str) -> Vec<u8> {
        serde_json::to_vec(&Envelope::request(
            "hello-1",
            Command::Hello {
                device_id: device_id.into(),
                protocol_version: PROTOCOL_VERSION,
                app_version: "test".into(),
                platform: "node".into(),
            },
        ))
        .unwrap()
    }

    async fn receive(phone: &mut Phone) -> Option<Envelope> {
        match next(&mut phone.ws).await? {
            Message::Binary(frame) => serde_json::from_slice(&phone.opener.open(&frame).ok()?).ok(),
            _ => None,
        }
    }

    async fn finish(ws: Client, handshake: DeviceHandshake, hs2: String) -> Phone {
        let (accepted, keys) = handshake.finish(hs2.as_bytes()).unwrap();
        let (sealer, opener) = keys.into_device_ciphers();
        let mut phone = Phone {
            ws,
            sealer,
            opener,
            device_id: accepted.device_id,
        };
        let frame = phone.sealer.seal(&hello(&phone.device_id)).unwrap();
        phone.ws.send(Message::binary(frame)).await.unwrap();
        let reply = receive(&mut phone).await.unwrap();
        assert!(matches!(
            reply.body,
            Body::Reply {
                outcome: Outcome::Ok { .. },
                ..
            }
        ));
        phone
    }

    async fn request(phone: &mut Phone, command: Command) -> Outcome {
        let frame = phone
            .sealer
            .seal(&serde_json::to_vec(&Envelope::request("r", command)).unwrap())
            .unwrap();
        phone.ws.send(Message::binary(frame)).await.unwrap();
        loop {
            if let Body::Reply { outcome, .. } = receive(phone).await.unwrap().body {
                return outcome;
            }
        }
    }

    async fn paired_phone(desktop: &Desktop, device: StaticSecret) -> Phone {
        let mode = pair_mode(desktop);
        let (ws, handshake, hs2) = handshake(desktop, device, mode).await.ok().unwrap();
        finish(ws, handshake, hs2).await
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn pairing_waits_for_allow_and_saves_only_after_hello() {
        let desktop = desktop(true).await;
        let mode = pair_mode(&desktop);
        let remote = desktop.remote.clone();
        let answer = tokio::spawn(async move {
            for _ in 0..100 {
                if let Some(request) = remote.0.pairing.status(now_millis()).request {
                    assert_eq!(request.device_name, "Test phone");
                    assert_eq!(
                        request.fingerprint,
                        fingerprint(PublicKey::from(&StaticSecret::from([9; 32])).as_bytes())
                    );
                    return remote.0.pairing.answer(&request.request_id, true);
                }
                tokio::time::sleep(Duration::from_millis(20)).await;
            }
            false
        });
        let (ws, handshake_state, hs2) = handshake(&desktop, StaticSecret::from([9; 32]), mode)
            .await
            .ok()
            .unwrap();
        assert!(answer.await.unwrap());
        assert!(desktop.remote.config().unwrap().devices.is_empty());
        let mut phone = finish(ws, handshake_state, hs2).await;
        let devices = desktop.remote.config().unwrap().devices;
        assert_eq!(devices.len(), 1);
        assert_eq!(devices[0].id, phone.device_id);
        assert_eq!(devices[0].name, "Test phone");
        let outcome = request(&mut phone, Command::Ping).await;
        assert!(matches!(outcome, Outcome::Ok { .. }));
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_denied_pairing_is_refused_with_4403() {
        let desktop = desktop(true).await;
        let mode = pair_mode(&desktop);
        let remote = desktop.remote.clone();
        tokio::spawn(async move {
            for _ in 0..100 {
                if let Some(request) = remote.0.pairing.status(now_millis()).request {
                    remote.0.pairing.answer(&request.request_id, false);
                    return;
                }
                tokio::time::sleep(Duration::from_millis(20)).await;
            }
        });
        let Err(mut ws) = handshake(&desktop, random_secret().unwrap(), mode).await else {
            panic!("a denied phone got hs2");
        };
        assert_eq!(close_code_of(&mut ws).await, Some(close_code::REVOKED));
        assert!(desktop.remote.config().unwrap().devices.is_empty());
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_token_works_once_and_never_after_expiry() {
        let desktop = desktop(false).await;
        let (token_id, pair_secret, _) = desktop.remote.0.pairing.issue(now_millis()).unwrap();
        let mode = || DeviceMode::Pair {
            token_id,
            pair_secret: pair_secret.clone(),
            device_name: "Phone".into(),
            platform: "node".into(),
        };
        let (ws, handshake_state, hs2) = handshake(&desktop, random_secret().unwrap(), mode())
            .await
            .ok()
            .unwrap();
        finish(ws, handshake_state, hs2).await;
        let Err(mut again) = handshake(&desktop, random_secret().unwrap(), mode()).await else {
            panic!("a used token paired twice");
        };
        assert_eq!(close_code_of(&mut again).await, Some(close_code::REVOKED));

        let (token_id, pair_secret, expires_at) = desktop.remote.0.pairing.issue(0).unwrap();
        assert!(expires_at < now_millis());
        let expired = DeviceMode::Pair {
            token_id,
            pair_secret,
            device_name: "P".into(),
            platform: "node".into(),
        };
        let Err(mut late) = handshake(&desktop, random_secret().unwrap(), expired).await else {
            panic!("an expired token paired");
        };
        assert_eq!(close_code_of(&mut late).await, Some(close_code::REVOKED));
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn unknown_devices_and_wrong_keys_get_the_same_refusal() {
        let desktop = desktop(false).await;
        let phone = paired_phone(&desktop, StaticSecret::from([3; 32])).await;
        let mut refusals = Vec::new();
        for (device, id) in [
            (StaticSecret::from([4; 32]), phone.device_id.clone()),
            (StaticSecret::from([3; 32]), "no-such-device".to_owned()),
        ] {
            let Err(mut ws) =
                handshake(&desktop, device, DeviceMode::Connect { device_id: id }).await
            else {
                panic!("an unknown device was accepted");
            };
            let refusal = match timeout(Duration::from_secs(5), ws.next()).await {
                Ok(Some(Ok(Message::Close(frame)))) => frame.map(|frame| u16::from(frame.code)),
                _ => None,
            };
            refusals.push(refusal);
        }
        assert_eq!(refusals, vec![Some(close_code::REVOKED); 2]);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn reconnect_then_revoke_sends_the_notice_then_4403() {
        let desktop = desktop(false).await;
        let device = StaticSecret::from([5; 32]);
        let first = paired_phone(&desktop, device.clone()).await;
        let device_id = first.device_id.clone();
        drop(first);
        let (ws, state, hs2) = handshake(
            &desktop,
            device,
            DeviceMode::Connect {
                device_id: device_id.clone(),
            },
        )
        .await
        .ok()
        .unwrap();
        let mut phone = finish(ws, state, hs2).await;
        tokio::time::sleep(Duration::from_millis(50)).await;
        assert!(
            desktop.remote.status().unwrap().devices[0]
                .connection
                .is_some()
        );
        desktop.remote.revoke(&device_id).unwrap();
        let notice = receive(&mut phone).await.unwrap();
        assert!(matches!(
            notice.body,
            Body::Event {
                event: Event::DeviceRevoked { .. }
            }
        ));
        assert_eq!(
            close_code_of(&mut phone.ws).await,
            Some(close_code::REVOKED)
        );
        assert!(desktop.remote.config().unwrap().devices.is_empty());
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_tampered_hello_closes_with_4400() {
        let desktop = desktop(false).await;
        let mode = pair_mode(&desktop);
        let (ws, state, hs2) = handshake(&desktop, random_secret().unwrap(), mode)
            .await
            .ok()
            .unwrap();
        let (accepted, keys) = state.finish(hs2.as_bytes()).unwrap();
        let (mut sealer, _) = keys.into_device_ciphers();
        let mut frame = sealer.seal(&hello(&accepted.device_id)).unwrap();
        frame[3] ^= 1;
        let mut ws = ws;
        ws.send(Message::binary(frame)).await.unwrap();
        assert_eq!(close_code_of(&mut ws).await, Some(close_code::BAD_FRAME));
        assert!(desktop.remote.config().unwrap().devices.is_empty());
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_replayed_frame_closes_with_4400() {
        let desktop = desktop(false).await;
        let mut phone = paired_phone(&desktop, random_secret().unwrap()).await;
        let frame = phone
            .sealer
            .seal(&serde_json::to_vec(&Envelope::request("p", Command::Ping)).unwrap())
            .unwrap();
        phone.ws.send(Message::binary(frame.clone())).await.unwrap();
        assert!(receive(&mut phone).await.is_some());
        phone.ws.send(Message::binary(frame)).await.unwrap();
        assert_eq!(
            close_code_of(&mut phone.ws).await,
            Some(close_code::BAD_FRAME)
        );
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn commands_wait_for_the_dispatcher() {
        let desktop = desktop(false).await;
        let mut phone = paired_phone(&desktop, random_secret().unwrap()).await;
        let outcome = request(&mut phone, Command::ListProjects).await;
        let Outcome::Error { error } = outcome else {
            panic!("expected desktopNotReady");
        };
        assert_eq!(error.code, ErrorCode::DesktopNotReady);
        let outcome = request(
            &mut phone,
            Command::WatchThread {
                thread_id: "t1".into(),
            },
        )
        .await;
        assert!(matches!(outcome, Outcome::Ok { .. }));
        assert_eq!(desktop.remote.0.hub.watch_set(), vec!["t1".to_owned()]);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn an_unsupported_version_gets_the_range_and_4426() {
        let desktop = desktop(false).await;
        let mut ws = open_socket(desktop.port).await;
        let (hs1, _) = device_hs1(
            &desktop_pk(&desktop),
            random_secret().unwrap(),
            random_secret().unwrap(),
            PROTOCOL_VERSION + 1,
            DeviceMode::Connect {
                device_id: "d".into(),
            },
        )
        .unwrap();
        send_hs1(&mut ws, hs1).await;
        let Some(Message::Text(refusal)) = next(&mut ws).await else {
            panic!("expected hsError");
        };
        assert!(refusal.contains("unsupportedVersion"));
        assert_eq!(
            close_code_of(&mut ws).await,
            Some(close_code::UNSUPPORTED_VERSION)
        );
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn an_oversized_first_frame_is_dropped_unread() {
        let desktop = desktop(false).await;
        let mut ws = open_socket(desktop.port).await;
        let _ = ws.send(Message::text("x".repeat(64 * 1024))).await;
        let outcome = timeout(Duration::from_secs(5), ws.next()).await.unwrap();
        assert!(!matches!(outcome, Some(Ok(Message::Text(_)))));
    }

    #[test]
    fn the_gate_caps_unauthenticated_sockets_and_rate_limits_each_address() {
        let gate = Gate::default();
        let now = Instant::now();
        let permits: Vec<Permit> = (0..MAX_UNAUTHENTICATED)
            .map(|index| {
                gate.admit(IpAddr::from([10, 0, 0, index as u8]), now)
                    .unwrap()
            })
            .collect();
        assert!(gate.admit(IpAddr::from([10, 0, 1, 1]), now).is_none());
        drop(permits);
        let ip = IpAddr::from([10, 0, 2, 2]);
        for _ in 0..HANDSHAKES_PER_IP {
            drop(gate.admit(ip, now).unwrap());
        }
        assert!(gate.admit(ip, now).is_none());
        assert!(gate.admit(ip, now + HANDSHAKE_WINDOW).is_some());
    }

    #[test]
    fn stored_devices_decode_to_their_key() {
        let key = PublicKey::from(&StaticSecret::from([1; 32]));
        let device = PairedDevice {
            id: "d".into(),
            name: "n".into(),
            platform: "p".into(),
            public_key: mood_protocol::handshake::encode(key.as_bytes()),
            paired_at: 0,
            last_seen_at: None,
        };
        assert_eq!(decode_public_key(&device.public_key), Some(key));
        assert_eq!(decode_public_key("short"), None);
    }
}
