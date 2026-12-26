use std::collections::HashMap;
use std::sync::Arc;
use std::time::Duration;

use futures_util::{SinkExt, StreamExt};
use mood_protocol::cipher::{Opener, Sealer};
use mood_protocol::handshake::{
    DeviceMode, PublicKey, StaticSecret, decode, device_hs1, random_secret,
};
use mood_protocol::{
    Body, Command, CommandResult, Envelope, ErrorCode, Event, Outcome, PROTOCOL_VERSION,
    ProtocolError,
};
use tokio::sync::{Notify, mpsc, oneshot, watch};
use tokio::time::{Instant, sleep, timeout_at};
use tokio_tungstenite::tungstenite::Message;

use super::config::{SavedEnvironment, Via};
use super::socket;
use super::ssh::{self, Bootstrap, Tunnel};
use super::{EnvironmentStatus, Environments};
use crate::remote::now_millis;

const STEP_WAIT: Duration = Duration::from_secs(10);
const PING_EVERY: Duration = Duration::from_secs(20);
const SILENCE_LIMIT: Duration = Duration::from_secs(45);
const FIRST_RETRY: Duration = Duration::from_secs(1);
const MAX_RETRY: Duration = Duration::from_secs(30);
const UPDATE_RECHECK: Duration = Duration::from_secs(5 * 60);
const UPDATE_ANSWER_WAIT: Duration = Duration::from_secs(60);
// Downloading and installing a release, then restarting, takes a while on a slow link.
const UPDATE_WINDOW: Duration = Duration::from_secs(10 * 60);
const UPDATE_RETRY: Duration = Duration::from_secs(5);
const UPDATE_REQUEST_ID: &str = "update";

pub struct Request {
    pub command: Command,
    pub reply: oneshot::Sender<Outcome>,
}

pub struct Handle {
    pub requests: mpsc::Sender<Request>,
    pub stop: watch::Sender<bool>,
    pub poke: Arc<Notify>,
}

pub(crate) enum Ended {
    Closed(String),
    NeedsUpdate {
        remote_version: String,
        updating: bool,
    },
    Revoked,
    Stopped,
}

struct Route {
    addresses: Vec<String>,
    port: u16,
    label: Option<String>,
    _tunnel: Option<Tunnel>,
}

// Over SSH every session starts the app there if it stopped, then opens a fresh tunnel that lives as long as it.
async fn route(saved: &SavedEnvironment) -> crate::error::AppResult<Route> {
    match (saved.via, &saved.ssh) {
        (Via::Ssh, Some(target)) => {
            let listening = ssh::bootstrap(target, &Bootstrap::Reconnect).await?;
            let tunnel = ssh::open_tunnel(target, listening.port).await?;
            Ok(Route {
                addresses: vec!["127.0.0.1".into()],
                port: tunnel.port,
                label: Some(format!("{} (SSH)", target.host)),
                _tunnel: Some(tunnel),
            })
        }
        _ => Ok(Route {
            addresses: saved.addresses.clone(),
            port: saved.port,
            label: None,
            _tunnel: None,
        }),
    }
}

pub fn offline(message: impl Into<String>) -> Outcome {
    Outcome::Error {
        error: ProtocolError::new(ErrorCode::DesktopNotReady, message),
    }
}

pub fn next_retry(previous: Option<Duration>) -> Duration {
    previous.map_or(FIRST_RETRY, |delay| (delay * 2).min(MAX_RETRY))
}

pub fn spawn(environments: Environments, id: String) -> Handle {
    let (requests, receiver) = mpsc::channel(64);
    let (stop, stopped) = watch::channel(false);
    let poke = Arc::new(Notify::new());
    tauri::async_runtime::spawn(run(environments, id, receiver, stopped, Arc::clone(&poke)));
    Handle {
        requests,
        stop,
        poke,
    }
}

async fn stop_signal(stopped: &mut watch::Receiver<bool>) {
    let _ = stopped.wait_for(|stop| *stop).await;
}

async fn wait(delay: Duration, poke: &Notify, stopped: &mut watch::Receiver<bool>) -> bool {
    tokio::select! {
        () = sleep(delay) => true,
        () = poke.notified() => true,
        () = stop_signal(stopped) => false,
    }
}

// Reconnects with backoff until the environment is removed; a version mismatch or revocation waits longer.
async fn run(
    environments: Environments,
    id: String,
    mut requests: mpsc::Receiver<Request>,
    mut stopped: watch::Receiver<bool>,
    poke: Arc<Notify>,
) {
    let mut delay = None;
    let mut updating_until: Option<Instant> = None;
    loop {
        if *stopped.borrow() {
            return;
        }
        let Some(saved) = environments.saved(&id) else {
            return;
        };
        let Ok(key) = environments.loaded_key().await else {
            environments.set_status(&id, EnvironmentStatus::offline("No pairing key.", None));
            if !wait(MAX_RETRY, &poke, &mut stopped).await {
                return;
            }
            continue;
        };
        if updating_until.is_none() {
            environments.set_status(&id, EnvironmentStatus::Connecting);
        }
        let ended = session(
            &environments,
            &saved,
            &key,
            &mut requests,
            &mut stopped,
            &mut delay,
        )
        .await;
        if matches!(
            environments.status(&id),
            EnvironmentStatus::Connected { .. }
        ) {
            updating_until = None;
        }
        let updating = updating_until.is_some_and(|until| Instant::now() < until);
        let pause = match ended {
            Ended::Stopped => return,
            Ended::Revoked => {
                environments.set_status(&id, EnvironmentStatus::Revoked);
                Duration::MAX
            }
            Ended::NeedsUpdate {
                remote_version,
                updating: true,
            } => {
                updating_until = Some(Instant::now() + UPDATE_WINDOW);
                environments.set_status(&id, EnvironmentStatus::Updating { remote_version });
                UPDATE_RETRY
            }
            // Until the window closes, a restart in progress looks like an old version or a refused connection.
            Ended::NeedsUpdate { .. } | Ended::Closed(_) if updating => UPDATE_RETRY,
            Ended::NeedsUpdate { remote_version, .. } => {
                updating_until = None;
                environments.set_status(
                    &id,
                    EnvironmentStatus::NeedsUpdate {
                        remote_version,
                        local_version: environments.app_version(),
                    },
                );
                UPDATE_RECHECK
            }
            Ended::Closed(error) => {
                updating_until = None;
                let next = next_retry(delay);
                delay = Some(next);
                let retry_at = now_millis() + next.as_millis() as u64;
                environments.set_status(&id, EnvironmentStatus::offline(error, Some(retry_at)));
                next
            }
        };
        let paused = if pause == Duration::MAX {
            tokio::select! {
                () = poke.notified() => true,
                () = stop_signal(&mut stopped) => false,
            }
        } else {
            wait(pause, &poke, &mut stopped).await
        };
        if !paused {
            return;
        }
    }
}

pub(crate) async fn session(
    environments: &Environments,
    saved: &SavedEnvironment,
    key: &StaticSecret,
    requests: &mut mpsc::Receiver<Request>,
    stopped: &mut watch::Receiver<bool>,
    delay: &mut Option<Duration>,
) -> Ended {
    let Ok(remote) = decode::<32>(&saved.remote_key).map(PublicKey::from) else {
        return Ended::Closed("The saved key of this environment is damaged.".into());
    };
    let route = tokio::select! {
        route = route(saved) => route,
        () = stop_signal(stopped) => return Ended::Stopped,
    };
    let route = match route {
        Ok(route) => route,
        Err(error) => return Ended::Closed(error.to_string()),
    };
    let (mut ws, address) = match socket::open(&route.addresses, route.port).await {
        Ok(opened) => opened,
        Err(error) => return Ended::Closed(error.to_string()),
    };
    let address = route.label.clone().unwrap_or(address);
    let Ok(ephemeral) = random_secret() else {
        return Ended::Closed("No random source.".into());
    };
    let mode = DeviceMode::Connect {
        device_id: saved.device_id.clone(),
    };
    let Ok((hs1, handshake)) = device_hs1(&remote, key.clone(), ephemeral, PROTOCOL_VERSION, mode)
    else {
        return Ended::Closed("The handshake could not start.".into());
    };
    if ws
        .send(Message::text(String::from_utf8_lossy(&hs1).into_owned()))
        .await
        .is_err()
    {
        return Ended::Closed("The other computer closed the connection.".into());
    }
    let hs2 = match socket::next_text(&mut ws, Instant::now() + STEP_WAIT).await {
        Ok(hs2) => hs2,
        Err(error) => return Ended::Closed(error.to_string()),
    };
    let keys = match handshake.finish(hs2.as_bytes()) {
        Ok((_, keys)) => keys,
        Err(error) => return Ended::Closed(socket::handshake_error(error).to_string()),
    };
    let (mut sealer, mut opener) = keys.into_device_ciphers();
    let hello = Envelope::request(
        "hello",
        Command::Hello {
            device_id: saved.device_id.clone(),
            protocol_version: PROTOCOL_VERSION,
            app_version: environments.app_version(),
            platform: std::env::consts::OS.into(),
        },
    );
    if let Err(error) = socket::send_sealed(&mut ws, &mut sealer, &hello).await {
        return Ended::Closed(error.to_string());
    }
    let remote_version =
        match socket::next_sealed(&mut ws, &mut opener, Instant::now() + STEP_WAIT).await {
            Ok(Envelope {
                body:
                    Body::Reply {
                        outcome: Outcome::Ok { result },
                        ..
                    },
                ..
            }) => match *result {
                CommandResult::Hello { app_version, .. } => app_version,
                _ => return Ended::Closed("The other computer did not say hello.".into()),
            },
            Ok(_) => return Ended::Closed("The other computer did not say hello.".into()),
            Err(error) => return Ended::Closed(error.to_string()),
        };
    if remote_version != environments.app_version() {
        let updating = match environments.take_update_request(&saved.id) {
            Some(reply) => request_update(&mut ws, &mut sealer, &mut opener, reply).await,
            None => false,
        };
        let _ = ws.close(None).await;
        return Ended::NeedsUpdate {
            remote_version,
            updating,
        };
    }
    *delay = None;
    if let Some(reply) = environments.take_update_request(&saved.id) {
        let _ = reply.send(Outcome::Error {
            error: ProtocolError::new(
                ErrorCode::InvalidState,
                format!("{} already runs Mood Code {remote_version}.", saved.name),
            ),
        });
    }
    environments.set_status(
        &saved.id,
        EnvironmentStatus::Connected {
            app_version: remote_version,
            address,
        },
    );

    let mut pending: HashMap<String, oneshot::Sender<Outcome>> = HashMap::new();
    let mut next_id: u64 = 0;
    let mut ping = tokio::time::interval_at(Instant::now() + PING_EVERY, PING_EVERY);
    let mut heard = Instant::now();
    loop {
        tokio::select! {
            () = stop_signal(stopped) => {
                let _ = ws.close(None).await;
                return Ended::Stopped;
            }
            request = requests.recv() => {
                let Some(request) = request else { return Ended::Stopped };
                next_id += 1;
                let id = format!("r{next_id}");
                let envelope = Envelope::request(id.clone(), request.command);
                if let Err(error) = socket::send_sealed(&mut ws, &mut sealer, &envelope).await {
                    let _ = request.reply.send(offline(error.to_string()));
                    return Ended::Closed(error.to_string());
                }
                pending.insert(id, request.reply);
            }
            message = ws.next() => {
                heard = Instant::now();
                let frame = match message {
                    Some(Ok(Message::Binary(frame))) => frame,
                    Some(Ok(Message::Ping(_) | Message::Pong(_) | Message::Frame(_))) => continue,
                    Some(Ok(Message::Text(_))) => return Ended::Closed("The other computer sent a plaintext frame.".into()),
                    Some(Ok(Message::Close(_))) | None | Some(Err(_)) => {
                        return Ended::Closed("The connection closed.".into());
                    }
                };
                let envelope = match socket::open_sealed(&mut opener, &frame) {
                    Ok(envelope) => envelope,
                    Err(error) => {
                        let _ = ws.close(None).await;
                        return Ended::Closed(error.to_string());
                    }
                };
                match envelope.body {
                    Body::Reply { id, outcome } => {
                        if let Some(reply) = pending.remove(&id) {
                            let _ = reply.send(outcome);
                        }
                    }
                    // Only the encrypted notice means revoked; a 4403 close is plaintext and only retried.
                    Body::Event { event: Event::DeviceRevoked { .. } } => return Ended::Revoked,
                    Body::Event { event } => environments.forward(&saved.id, event),
                    Body::Request { .. } => {}
                }
            }
            _ = ping.tick() => {
                if heard.elapsed() > SILENCE_LIMIT {
                    return Ended::Closed("The other computer stopped answering.".into());
                }
                if ws.send(Message::Ping(Vec::new().into())).await.is_err() {
                    return Ended::Closed("The connection closed.".into());
                }
            }
        }
    }
}

// The only command a client sends to a remote on another version: everything else needs both on the same one.
async fn request_update(
    ws: &mut socket::Client,
    sealer: &mut Sealer,
    opener: &mut Opener,
    reply: oneshot::Sender<Outcome>,
) -> bool {
    let envelope = Envelope::request(UPDATE_REQUEST_ID, Command::AppUpdate);
    if let Err(error) = socket::send_sealed(ws, sealer, &envelope).await {
        let _ = reply.send(offline(error.to_string()));
        return false;
    }
    let deadline = Instant::now() + UPDATE_ANSWER_WAIT;
    loop {
        match socket::next_sealed(ws, opener, deadline).await {
            Ok(Envelope {
                body: Body::Reply { id, outcome },
                ..
            }) if id == UPDATE_REQUEST_ID => {
                let updating = matches!(
                    &outcome,
                    Outcome::Ok { result } if matches!(
                        result.as_ref(),
                        CommandResult::AppUpdate { version: Some(_) }
                    )
                );
                let _ = reply.send(outcome);
                return updating;
            }
            Ok(_) => {}
            Err(error) => {
                let _ = reply.send(offline(error.to_string()));
                return false;
            }
        }
    }
}

pub async fn request(handle_tx: mpsc::Sender<Request>, command: Command, name: &str) -> Outcome {
    let (reply, answer) = oneshot::channel();
    // A replacement in thousands of files, or a search through all of them, takes its time.
    let wait = match command {
        Command::ProjectSearch { .. } => Duration::from_secs(600),
        // The other computer gives itself 60 s for these.
        Command::SetThreadChoice { .. }
        | Command::ForkThread { .. }
        | Command::RewindThread { .. }
        | Command::GetChanges { .. }
        | Command::GetChangePatch { .. }
        | Command::ListWorktrees { .. }
        | Command::PreviewWorktreeRemoval { .. }
        | Command::RemoveWorktree { .. }
        | Command::PreviewWorktreeMerge { .. }
        | Command::MergeIntoParent { .. }
        | Command::BringBackWorktree { .. }
        | Command::SearchThreads { .. }
        | Command::SearchInFiles { .. } => Duration::from_secs(65),
        // And 7 minutes for one that runs the project's hooks.
        Command::MergeWorktree { .. } => Duration::from_secs(7 * 60 + 5),
        _ => Duration::from_secs(30),
    };
    if handle_tx.send(Request { command, reply }).await.is_err() {
        return offline(format!("{name} is offline."));
    }
    let deadline = Instant::now() + wait;
    match timeout_at(deadline, answer).await {
        Ok(Ok(outcome)) => outcome,
        Ok(Err(_)) => offline(format!("{name} went offline.")),
        Err(_) => Outcome::Error {
            error: ProtocolError::new(
                ErrorCode::Timeout,
                format!("{name} did not answer in time."),
            ),
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn retries_double_up_to_thirty_seconds() {
        let mut delay = None;
        let mut seen = Vec::new();
        for _ in 0..7 {
            let next = next_retry(delay);
            seen.push(next.as_secs());
            delay = Some(next);
        }
        assert_eq!(seen, vec![1, 2, 4, 8, 16, 30, 30]);
    }
}
