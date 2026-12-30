mod bridge;
pub mod config;
pub(crate) mod files;
pub mod grants;
mod hub;
pub mod keys;
mod net;
pub mod pairing;
mod push;
mod relay;
mod server;
mod simulators;
mod terminals;
mod watch;

use std::collections::HashMap;
use std::net::{IpAddr, Ipv4Addr};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};

use mood_protocol::envelope::close_code;
use mood_protocol::handshake::{PublicKey, StaticSecret, encode};
use mood_protocol::previews::DatabaseQuery;
use mood_protocol::push::{PushEvent, PushTarget};
use mood_protocol::{
    CommandResult, ErrorCode, Event, FileExpected, FileTransferMode, Outcome, ProtocolError,
};
use serde::Serialize;
use tauri::ipc::Channel;
use tauri::{AppHandle, Emitter, Manager, State};

use crate::error::{AppError, AppResult, blocking};
use crate::system::keys::store_for;
use crate::terminal::{Mirrored, Terminals};
use bridge::{Bridge, BridgeMessage, WatcherEvent};
use config::{ConfigPatch, DeviceKind, ListenMode, PairedDevice, RemoteConfig};
use hub::{Hub, Mark};
use net::{NetAddress, PeerKind};
use pairing::{DesktopLinkData, PairLinkData, PairStart, Pairing, PairingStatus};
use relay::{RelayTarget, Relays};
use server::{Gate, Lifecycle};

const LAST_SEEN_EVERY_MS: u64 = 60_000;

pub fn now_millis() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|elapsed| elapsed.as_millis() as u64)
        .unwrap_or(0)
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(
    tag = "state",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum ServerState {
    Off,
    Listening { port: u16 },
    PortInUse { port: u16 },
    Error { message: String },
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceStatus {
    id: String,
    name: String,
    platform: String,
    paired_at: u64,
    last_seen_at: Option<u64>,
    fingerprint: String,
    connection: Option<PeerKind>,
    kind: DeviceKind,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteStatus {
    enabled: bool,
    port: u16,
    listen: ListenMode,
    custom_addresses: Vec<String>,
    server: ServerState,
    addresses: Vec<NetAddress>,
    machine_name: String,
    devices: Vec<DeviceStatus>,
    pairing: PairingStatus,
    dispatcher: bool,
}

#[derive(Default)]
struct Inner {
    app: OnceLock<AppHandle>,
    data_dir: OnceLock<PathBuf>,
    config: Mutex<RemoteConfig>,
    // Held across a whole read, change and save of remote.json, so `config` is never locked during an fsync.
    saving: Mutex<()>,
    generation: AtomicU64,
    key: Mutex<Option<Arc<StaticSecret>>>,
    state: Mutex<Option<ServerState>>,
    lifecycle: Lifecycle,
    hub: Hub,
    bridge: Bridge,
    pairing: Pairing,
    gate: Gate,
    mirror: terminals::Mirror,
    relays: Relays,
    file_watches: watch::FileWatches,
    simulators: simulators::SimulatorWatches,
    push: Arc<push::Push>,
    seen: Mutex<HashMap<String, u64>>,
}

#[derive(Clone, Default)]
pub struct Remote(Arc<Inner>);

fn lock<T>(mutex: &Mutex<T>) -> AppResult<MutexGuard<'_, T>> {
    mutex
        .lock()
        .map_err(|_| AppError::msg("Mobile connections are unavailable."))
}

const MACHINE_NAME_ENV: &str = "MOOD_CODE_MACHINE_NAME";

fn pick_machine_name(given: Option<String>, device: Option<String>) -> String {
    [given, device]
        .into_iter()
        .flatten()
        .find(|name| !name.trim().is_empty())
        .unwrap_or_else(|| "Mood Code".into())
}

pub fn machine_name() -> String {
    pick_machine_name(
        std::env::var(MACHINE_NAME_ENV).ok(),
        whoami::devicename().ok(),
    )
}

fn revoked_notice(reason: Option<&str>) -> Event {
    Event::DeviceRevoked {
        reason: reason.map(str::to_owned),
    }
}

impl Remote {
    pub fn init(&self, app: &AppHandle, data_dir: PathBuf) {
        let _ = self.0.app.set(app.clone());
        self.load(data_dir);
        let mirror = self.clone();
        app.state::<Terminals>()
            .observe(Arc::new(move |terminal, event| match event {
                Mirrored::Output(bytes) => mirror.0.mirror.output(&mirror.0.hub, terminal, bytes),
                Mirrored::Exited(code) => mirror.0.mirror.exited(&mirror.0.hub, terminal, code),
            }));
        tauri::async_runtime::spawn_blocking(|| {
            simulators::forget_old_pictures(&std::env::temp_dir());
        });
        let remote = self.clone();
        tauri::async_runtime::spawn(async move {
            remote.apply_server().await;
            remote.watch_addresses().await;
        });
    }

    fn load(&self, data_dir: PathBuf) {
        let loaded = config::load(&data_dir);
        let paired = loaded.devices.iter().map(|device| device.id.clone());
        self.0.push.load(&data_dir, &paired.collect());
        if let Ok(mut config) = self.0.config.lock() {
            *config = loaded;
        }
        let _ = self.0.data_dir.set(data_dir);
    }

    fn data_dir(&self) -> AppResult<&PathBuf> {
        self.0
            .data_dir
            .get()
            .ok_or_else(|| AppError::msg("Mobile connections are still starting."))
    }

    fn config(&self) -> AppResult<RemoteConfig> {
        Ok(lock(&self.0.config)?.clone())
    }

    fn update_config(
        &self,
        change: impl FnOnce(&mut RemoteConfig) -> AppResult<()>,
    ) -> AppResult<RemoteConfig> {
        let data_dir = self.data_dir()?.clone();
        let _saving = lock(&self.0.saving)?;
        let mut next = self.config()?;
        change(&mut next)?;
        config::save(&data_dir, &next)?;
        *lock(&self.0.config)? = next.clone();
        Ok(next)
    }

    fn generation(&self) -> u64 {
        self.0.generation.load(Ordering::Acquire)
    }

    fn bump_generation(&self) {
        self.0.generation.fetch_add(1, Ordering::AcqRel);
    }

    fn server_state(&self) -> ServerState {
        self.0
            .state
            .lock()
            .ok()
            .and_then(|state| state.clone())
            .unwrap_or(ServerState::Off)
    }

    fn set_server_state(&self, state: ServerState) {
        if let Ok(mut current) = self.0.state.lock() {
            *current = Some(state);
        }
    }

    fn changed(&self) {
        if let Some(app) = self.0.app.get() {
            let _ = app.emit("remote-changed", ());
        }
    }

    fn desktop_key(&self) -> Option<Arc<StaticSecret>> {
        self.0.key.lock().ok()?.clone()
    }

    fn load_key(&self) -> AppResult<Arc<StaticSecret>> {
        if let Some(key) = self.desktop_key() {
            return Ok(key);
        }
        let store = store_for(self.data_dir()?, keys::SERVER_KEY);
        let key = Arc::new(keys::load_or_create(&store)?);
        *lock(&self.0.key)? = Some(Arc::clone(&key));
        Ok(key)
    }

    fn device_kind(&self, device_id: &str) -> Option<DeviceKind> {
        let config = self.0.config.lock().ok()?;
        config.device(device_id).map(|device| device.kind)
    }

    fn device_key(&self, device_id: &str) -> Option<PublicKey> {
        let config = self.0.config.lock().ok()?;
        let device = config.device(device_id)?;
        server::decode_public_key(&device.public_key)
    }

    fn add_device(&self, id: &str, device: server::NewDevice, generation: u64) -> AppResult<()> {
        let now = now_millis();
        let mut replaced = Vec::new();
        self.update_config(|config| {
            if self.generation() != generation {
                return Err(AppError::msg("The pairing key was reset."));
            }
            replaced = config.add_device(PairedDevice {
                id: id.to_owned(),
                name: device.name,
                platform: device.platform,
                public_key: device.public_key,
                paired_at: now,
                last_seen_at: Some(now),
                kind: device.kind,
            });
            Ok(())
        })?;
        for old in replaced {
            if let Err(error) = self.0.push.forget(&old) {
                eprintln!("Could not remove the notifications of a phone: {error}");
            }
            self.0.hub.close_device(&old, close_code::REPLACED, None);
        }
        self.changed();
        Ok(())
    }

    async fn approve_pairing(&self, device: &server::NewDevice, key: &PublicKey) -> bool {
        let request_id = uuid::Uuid::new_v4().to_string();
        let Some(answer) = self.0.pairing.ask(
            request_id.clone(),
            device.name.clone(),
            device.platform.clone(),
            server::device_fingerprint(key),
            device.kind,
        ) else {
            return false;
        };
        self.changed();
        let allowed = server::wait_for_approval(answer).await;
        self.0.pairing.forget_ask(&request_id);
        self.changed();
        allowed
    }

    fn app_version(&self) -> String {
        self.0.app.get().map_or_else(
            || env!("CARGO_PKG_VERSION").to_owned(),
            |app| app.package_info().version.to_string(),
        )
    }

    fn hello_result(&self, version: u16) -> CommandResult {
        CommandResult::Hello {
            app_version: self.app_version(),
            machine_name: machine_name(),
            protocol_version: version,
            capabilities: bridge::capabilities(),
            desktop_ready: self.0.bridge.attached(),
            server_time: now_millis(),
        }
    }

    fn connections_changed(&self) {
        self.0.bridge.send(BridgeMessage::Connections {
            count: self.0.hub.count(),
            desktops: self.0.hub.desktop_count(),
        });
        self.changed();
    }

    // A second connection of the same phone goes on with what the first one asked.
    fn device_gone(&self, device_id: &str) {
        if self.0.hub.conn_of(device_id).is_none() {
            self.0.bridge.send(BridgeMessage::DeviceGone {
                device_id: device_id.to_owned(),
            });
        }
    }

    fn send_watch_set(&self) {
        self.0.bridge.send(BridgeMessage::WatchSet {
            thread_ids: self.0.hub.watch_set(),
        });
    }

    // Written at most once a minute per device, and always when a connection opens or closes.
    fn touch(&self, device_id: &str, force: bool) {
        let now = now_millis();
        {
            let Ok(mut seen) = self.0.seen.lock() else {
                return;
            };
            let last = seen.get(device_id).copied().unwrap_or(0);
            if !force && now.saturating_sub(last) < LAST_SEEN_EVERY_MS {
                return;
            }
            seen.insert(device_id.to_owned(), now);
        }
        let remote = self.clone();
        let device_id = device_id.to_owned();
        tokio::task::spawn_blocking(move || {
            let saved = remote.update_config(|config| {
                if let Some(device) = config
                    .devices
                    .iter_mut()
                    .find(|device| device.id == device_id)
                {
                    device.last_seen_at = Some(now);
                }
                Ok(())
            });
            if let Err(error) = saved {
                eprintln!("Could not save when a phone was last seen: {error}");
            }
        });
    }

    fn close_device(&self, device_id: &str) {
        self.0
            .hub
            .close_device(device_id, close_code::REVOKED, Some(&revoked_notice(None)));
    }

    fn listen_address(config: &RemoteConfig) -> Result<IpAddr, String> {
        match config.listen {
            ListenMode::All => Ok(IpAddr::V4(Ipv4Addr::UNSPECIFIED)),
            ListenMode::Tailscale => net::tailscale_address(&net::addresses())
                .map(IpAddr::V4)
                .ok_or_else(|| "Tailscale is not running on this computer.".to_owned()),
            ListenMode::Localhost => Ok(IpAddr::V4(Ipv4Addr::LOCALHOST)),
        }
    }

    async fn apply_server(&self) {
        let mut running = self.0.lifecycle.lock().await;
        let Ok(config) = self.config() else {
            return;
        };
        let wanted = config
            .enabled
            .then(|| Self::listen_address(&config).map(|ip| (ip, config.port)));
        if let (Some(current), Some(Ok((ip, port)))) = (running.as_ref(), &wanted)
            && current.ip == *ip
            && current.port == *port
        {
            return;
        }
        if let Some(current) = running.take() {
            self.stop_server(&current);
        }
        let state = match wanted {
            None => ServerState::Off,
            Some(Err(message)) => ServerState::Error { message },
            Some(Ok((ip, port))) => match self.start_server(ip, port).await {
                Ok(started) => {
                    let port = started.port;
                    *running = Some(started);
                    self.write_listening(port);
                    ServerState::Listening { port }
                }
                Err(error) if error.kind() == std::io::ErrorKind::AddrInUse => {
                    ServerState::PortInUse { port }
                }
                Err(error) => ServerState::Error {
                    message: error.to_string(),
                },
            },
        };
        self.set_server_state(state);
        self.connections_changed();
    }

    fn write_listening(&self, port: u16) {
        let (Ok(data_dir), Some(key)) = (self.data_dir(), self.desktop_key()) else {
            return;
        };
        let listening = grants::Listening {
            pid: std::process::id(),
            port,
            key: encode(server::desktop_public_key(&key).as_bytes()),
            name: machine_name(),
            version: self.app_version(),
        };
        grants::write_listening(data_dir, &listening);
    }

    fn ssh_grant(
        &self,
        token_id: &mood_protocol::handshake::TokenId,
    ) -> Option<mood_protocol::handshake::PairSecret> {
        grants::redeem(self.data_dir().ok()?, token_id, now_millis() / 1000)
    }

    // Live sessions and a phone waiting on Allow end too, not only the accept loop.
    fn stop_server(&self, running: &server::Running) {
        if let Ok(data_dir) = self.data_dir() {
            grants::remove_listening(data_dir);
        }
        self.bump_generation();
        self.0.pairing.cancel();
        running.stop();
        self.0.hub.close_all(close_code::GOING_AWAY, None);
    }

    async fn start_server(&self, ip: IpAddr, port: u16) -> std::io::Result<server::Running> {
        let remote = self.clone();
        blocking(move || remote.load_key().map(|_| ()))
            .await
            .map_err(|error| std::io::Error::other(error.to_string()))?;
        server::start(self.clone(), ip, port).await
    }

    // Tailscale-only listening follows the 100.x address when it changes.
    async fn watch_addresses(&self) {
        let mut tick = tokio::time::interval(std::time::Duration::from_secs(30));
        loop {
            tick.tick().await;
            let Ok(config) = self.config() else { continue };
            if !config.enabled || config.listen != ListenMode::Tailscale {
                continue;
            }
            let bound = self
                .0
                .lifecycle
                .lock()
                .await
                .as_ref()
                .map(|running| running.ip);
            if bound != Self::listen_address(&config).ok() {
                self.apply_server().await;
            }
        }
    }

    pub fn shutdown(&self) {
        if let Ok(data_dir) = self.data_dir() {
            grants::remove_listening(data_dir);
        }
        self.0.hub.close_all(close_code::GOING_AWAY, None);
        self.0.simulators.shutdown();
    }

    pub fn page_loading(&self) {
        if self.0.bridge.detach() {
            self.0.hub.broadcast(&Event::DesktopStatus { ready: false });
        }
    }

    pub fn relay_output(&self, environment_id: &str, terminal_id: &str, data: &str) {
        if self.0.hub.count() == 0 {
            return;
        }
        let target = RelayTarget {
            environment_id: environment_id.to_owned(),
            terminal_id: terminal_id.to_owned(),
        };
        if let Some(id) = self.0.relays.id_for(target) {
            self.0.mirror.output(&self.0.hub, id, data.as_bytes());
        }
    }

    pub fn relay_exited(&self, environment_id: &str, terminal_id: &str, code: Option<i32>) {
        let target = RelayTarget {
            environment_id: environment_id.to_owned(),
            terminal_id: terminal_id.to_owned(),
        };
        if let Some(id) = self.0.relays.remove(&target) {
            let code = code.and_then(|code| u32::try_from(code).ok());
            self.0.mirror.exited(&self.0.hub, id, code);
        }
    }

    pub fn relay_offline(&self, environment_id: &str) {
        for id in self.0.relays.remove_environment(environment_id) {
            self.0.mirror.exited(&self.0.hub, id, None);
        }
    }

    fn pair_addresses(config: &RemoteConfig, addresses: &[NetAddress]) -> Vec<String> {
        let mut list: Vec<String> = addresses
            .iter()
            .filter(|address| match config.listen {
                ListenMode::All => true,
                ListenMode::Tailscale => address.kind == net::AddressKind::Tailscale,
                ListenMode::Localhost => false,
            })
            .map(|address| address.ip.clone())
            .collect();
        for custom in &config.custom_addresses {
            if !list.contains(custom) {
                list.push(custom.clone());
            }
        }
        list
    }

    fn start_pairing(&self, kind: DeviceKind) -> AppResult<PairStart> {
        let ServerState::Listening { port } = self.server_state() else {
            return Err(AppError::msg(
                "Turn on Allow mobile connections before pairing a device.",
            ));
        };
        let key = self.load_key()?;
        let config = self.config()?;
        let public_key = server::desktop_public_key(&key);
        let fingerprint = server::device_fingerprint(&public_key);
        if kind == DeviceKind::Desktop {
            let (code, expires_at) = self.0.pairing.issue_desktop(now_millis())?;
            let link = pairing::desktop_link(&DesktopLinkData {
                v: mood_protocol::PROTOCOL_VERSION,
                n: machine_name(),
                a: Self::pair_addresses(&config, &net::addresses()),
                p: port,
                k: encode(public_key.as_bytes()),
                c: code.clone(),
                x: expires_at,
            })?;
            self.changed();
            return Ok(PairStart {
                link,
                svg: String::new(),
                expires_at,
                code: Some(pairing::display_code(&code)),
                fingerprint,
            });
        }
        let (token, secret, expires_at) = self.0.pairing.issue(now_millis())?;
        let data = PairLinkData {
            v: mood_protocol::PROTOCOL_VERSION,
            n: machine_name(),
            a: Self::pair_addresses(&config, &net::addresses()),
            p: port,
            k: encode(public_key.as_bytes()),
            t: encode(&token),
            s: encode(&secret[..]),
            x: expires_at,
        };
        let link = pairing::link(&data)?;
        let svg = pairing::qr_svg(&link)?;
        self.changed();
        Ok(PairStart {
            link,
            svg,
            expires_at,
            code: None,
            fingerprint,
        })
    }

    fn revoke(&self, device_id: &str) -> AppResult<()> {
        self.forget_device(device_id)?;
        self.disconnect_device(device_id);
        Ok(())
    }

    pub(crate) fn forget_device(&self, device_id: &str) -> AppResult<()> {
        let saved = self.update_config(|config| {
            config.devices.retain(|device| device.id != device_id);
            Ok(())
        });
        // After the device: `register_push` refuses from here on, and what it saved just before goes now.
        // The next start drops a token whose file could not be written.
        if let Err(error) = self.0.push.forget(device_id) {
            eprintln!("Could not remove the notifications of a phone: {error}");
        }
        saved.map(|_| ())
    }

    fn register_push(
        &self,
        device_id: &str,
        token: String,
        events: Vec<PushEvent>,
    ) -> AppResult<Vec<PushEvent>> {
        let events = self.0.push.register(device_id, token, events)?;
        if self.device_key(device_id).is_none() {
            self.0.push.forget(device_id)?;
            return Err(AppError::msg("This phone is no longer paired."));
        }
        Ok(events)
    }

    pub(crate) fn disconnect_device(&self, device_id: &str) {
        self.close_device(device_id);
        self.connections_changed();
    }

    fn reset_key(&self) -> AppResult<()> {
        self.bump_generation();
        let store = store_for(self.data_dir()?, keys::SERVER_KEY);
        let key = keys::replace(&store)?;
        *lock(&self.0.key)? = Some(Arc::new(key));
        self.0.pairing.cancel();
        // Sessions end before the save: a failed write must not leave a phone connected after the reset.
        self.0.hub.close_all(
            close_code::REVOKED,
            Some(&revoked_notice(Some("The computer reset its pairing key."))),
        );
        self.connections_changed();
        let saved = self.update_config(|config| {
            config.devices.clear();
            Ok(())
        });
        if let Err(error) = self.0.push.forget_all() {
            eprintln!("Could not remove the notifications of the phones: {error}");
        }
        saved.map(|_| ())
    }

    pub fn status(&self) -> AppResult<RemoteStatus> {
        let config = self.config()?;
        let peers = self.0.hub.peers();
        let devices = config
            .devices
            .iter()
            .map(|device| DeviceStatus {
                id: device.id.clone(),
                name: device.name.clone(),
                platform: device.platform.clone(),
                paired_at: device.paired_at,
                last_seen_at: device.last_seen_at,
                fingerprint: server::decode_public_key(&device.public_key)
                    .map(|key| server::device_fingerprint(&key))
                    .unwrap_or_default(),
                connection: peers.get(&device.id).copied(),
                kind: device.kind,
            })
            .collect();
        Ok(RemoteStatus {
            enabled: config.enabled,
            port: config.port,
            listen: config.listen,
            custom_addresses: config.custom_addresses,
            server: self.server_state(),
            addresses: net::addresses(),
            machine_name: machine_name(),
            devices,
            pairing: self.0.pairing.status(now_millis()),
            dispatcher: self.0.bridge.attached(),
        })
    }
}

impl push::Phones for Remote {
    fn may_push(&self, device_id: &str) -> bool {
        self.0
            .config
            .lock()
            .is_ok_and(|config| config.enabled && config.device(device_id).is_some())
    }

    fn mark(&self, device_id: &str) -> Mark {
        self.0.hub.mark(device_id)
    }

    fn is_here(&self, device_id: &str, since: Mark) -> bool {
        self.0.hub.is_here(device_id, since)
    }
}

#[tauri::command]
pub async fn remote_status(remote: State<'_, Remote>) -> AppResult<RemoteStatus> {
    let remote = remote.inner().clone();
    blocking(move || remote.status()).await
}

#[tauri::command]
pub async fn remote_configure(
    remote: State<'_, Remote>,
    patch: ConfigPatch,
) -> AppResult<RemoteStatus> {
    let remote = remote.inner().clone();
    let saved = remote.clone();
    blocking(move || saved.update_config(|config| config::apply(config, patch))).await?;
    remote.apply_server().await;
    remote.changed();
    remote.status()
}

#[tauri::command]
pub async fn remote_pair_start(
    remote: State<'_, Remote>,
    kind: Option<DeviceKind>,
) -> AppResult<PairStart> {
    let remote = remote.inner().clone();
    blocking(move || remote.start_pairing(kind.unwrap_or_default())).await
}

#[tauri::command]
pub async fn remote_pair_cancel(remote: State<'_, Remote>) -> AppResult<()> {
    remote.0.pairing.cancel();
    remote.changed();
    Ok(())
}

#[tauri::command]
pub async fn remote_pair_answer(
    remote: State<'_, Remote>,
    request_id: String,
    allow: bool,
) -> AppResult<bool> {
    Ok(remote.0.pairing.answer(&request_id, allow))
}

#[tauri::command]
pub async fn remote_revoke(remote: State<'_, Remote>, device_id: String) -> AppResult<()> {
    let remote = remote.inner().clone();
    blocking(move || remote.revoke(&device_id)).await
}

#[tauri::command]
pub async fn remote_reset_key(remote: State<'_, Remote>) -> AppResult<()> {
    let remote = remote.inner().clone();
    blocking(move || remote.reset_key()).await
}

#[tauri::command]
pub async fn remote_attach(
    remote: State<'_, Remote>,
    on_message: Channel<BridgeMessage>,
) -> AppResult<()> {
    remote.0.bridge.attach(on_message);
    remote.send_watch_set();
    remote.connections_changed();
    remote
        .0
        .hub
        .broadcast(&Event::DesktopStatus { ready: true });
    Ok(())
}

#[tauri::command]
pub async fn remote_reply(
    remote: State<'_, Remote>,
    dispatch_id: u64,
    outcome: Outcome,
) -> AppResult<()> {
    bridge::reply(&remote, dispatch_id, outcome);
    Ok(())
}

#[tauri::command]
pub async fn remote_push(
    remote: State<'_, Remote>,
    event: PushEvent,
    target: PushTarget,
) -> AppResult<()> {
    push::announce(&remote.0.push, event, &target, remote.inner());
    Ok(())
}

#[tauri::command]
pub async fn remote_file_list(root: String, path: String) -> AppResult<Outcome> {
    blocking(move || Ok(outcome(files::list(Path::new(&root), &path)))).await
}

#[tauri::command]
pub async fn remote_file_write(
    root: String,
    path: String,
    text: String,
    expected: Option<FileExpected>,
    keep_line_endings: Option<bool>,
) -> AppResult<Outcome> {
    let keep = keep_line_endings == Some(true);
    blocking(move || {
        let root = Path::new(&root);
        Ok(outcome(files::write(root, &path, &text, expected, keep)))
    })
    .await
}

#[tauri::command]
pub async fn remote_file_read(
    root: String,
    path: String,
    max_bytes: Option<u32>,
) -> AppResult<Outcome> {
    blocking(move || Ok(outcome(files::read(Path::new(&root), &path, max_bytes)))).await
}

#[tauri::command]
pub async fn remote_file_piece(
    root: String,
    path: String,
    offset: u64,
    max_bytes: Option<u32>,
) -> AppResult<Outcome> {
    blocking(move || {
        Ok(outcome(files::piece(
            Path::new(&root),
            &path,
            offset,
            max_bytes,
        )))
    })
    .await
}

#[tauri::command]
pub async fn remote_database_tables(root: String, path: String) -> AppResult<Outcome> {
    blocking(move || Ok(outcome(files::database_tables(Path::new(&root), &path)))).await
}

#[tauri::command]
pub async fn remote_database_rows(
    root: String,
    path: String,
    query: DatabaseQuery,
) -> AppResult<Outcome> {
    blocking(move || {
        Ok(outcome(files::database_rows(
            Path::new(&root),
            &path,
            &query,
        )))
    })
    .await
}

#[tauri::command]
pub async fn remote_file_create(root: String, path: String, directory: bool) -> AppResult<Outcome> {
    blocking(move || Ok(outcome(files::create(Path::new(&root), &path, directory)))).await
}

#[tauri::command]
pub async fn remote_file_rename(root: String, path: String, name: String) -> AppResult<Outcome> {
    blocking(move || Ok(outcome(files::rename(Path::new(&root), &path, &name)))).await
}

#[tauri::command]
pub async fn remote_file_trash(root: String, paths: Vec<String>) -> AppResult<Outcome> {
    blocking(move || Ok(outcome(files::trash(Path::new(&root), &paths)))).await
}

#[tauri::command]
pub async fn remote_file_transfer(
    root: String,
    paths: Vec<String>,
    folder: String,
    mode: FileTransferMode,
) -> AppResult<Outcome> {
    blocking(move || {
        Ok(outcome(files::transfer(
            Path::new(&root),
            &paths,
            &folder,
            mode,
        )))
    })
    .await
}

#[tauri::command]
pub async fn remote_files_watch(
    remote: State<'_, Remote>,
    device_id: String,
    project_id: String,
    root: String,
) -> AppResult<Outcome> {
    let Some(conn) = remote.0.hub.conn_of(&device_id) else {
        return Ok(Outcome::Error {
            error: ProtocolError::new(ErrorCode::InvalidState, "That device is not connected."),
        });
    };
    let remote = remote.inner().clone();
    let watched = blocking(move || {
        let sender = remote.clone();
        remote
            .0
            .file_watches
            .watch(conn, project_id, Path::new(&root), move |event| {
                sender
                    .0
                    .hub
                    .send(conn, mood_protocol::Envelope::event(event));
            })
    })
    .await;
    Ok(match watched {
        Ok(()) => outcome(Ok(CommandResult::FileWatch)),
        Err(error) => Outcome::Error {
            error: ProtocolError::new(ErrorCode::BadRequest, error.to_string()),
        },
    })
}

#[tauri::command]
pub async fn remote_files_unwatch(
    remote: State<'_, Remote>,
    device_id: String,
    project_id: String,
) -> AppResult<()> {
    let Some(conn) = remote.0.hub.conn_of(&device_id) else {
        return Ok(());
    };
    let remote = remote.inner().clone();
    blocking(move || {
        remote.0.file_watches.unwatch(conn, &project_id);
        Ok(())
    })
    .await
}

// A client's project is copied here to run its turns; the id is the client's project id, checked as a plain key.
#[tauri::command]
pub async fn remote_mirror_folder(app: tauri::AppHandle, project_id: String) -> AppResult<String> {
    if !crate::environments::sync::is_key(&project_id) {
        return Err(AppError::msg("That project id cannot name a folder."));
    }
    let folder = crate::app::store::user_dir(&app)?
        .join("mirrors")
        .join(project_id);
    blocking(move || {
        std::fs::create_dir_all(&folder)?;
        Ok(folder.canonicalize()?.to_string_lossy().into_owned())
    })
    .await
}

// The folder a paired desktop chose for a new project, checked again to be inside home.
#[tauri::command]
pub async fn remote_project_folder(path: String) -> AppResult<String> {
    let home = crate::providers::accounts::home()
        .ok_or_else(|| AppError::msg("This computer has no home folder."))?;
    blocking(move || {
        files::project_folder(&home, &path)
            .map(|folder| folder.to_string_lossy().into_owned())
            .map_err(|error| AppError::msg(error.message))
    })
    .await
}

#[tauri::command]
pub async fn remote_project_choices(path: String) -> AppResult<Outcome> {
    let home = crate::providers::accounts::home()
        .ok_or_else(|| AppError::msg("This computer has no home folder."))?;
    blocking(move || Ok(outcome(files::project_choices(&home, &path)))).await
}

#[tauri::command]
pub async fn remote_terminal_relay(
    remote: State<'_, Remote>,
    environment_id: String,
    terminal_ids: Vec<String>,
) -> AppResult<Vec<Option<u32>>> {
    Ok(terminal_ids
        .into_iter()
        .map(|terminal_id| {
            remote.0.relays.id_for(RelayTarget {
                environment_id: environment_id.clone(),
                terminal_id,
            })
        })
        .collect())
}

fn outcome(result: Result<CommandResult, mood_protocol::ProtocolError>) -> Outcome {
    match result {
        Ok(result) => Outcome::Ok {
            result: Box::new(result),
        },
        Err(error) => Outcome::Error { error },
    }
}

#[tauri::command]
pub async fn remote_publish(
    remote: State<'_, Remote>,
    events: Vec<Event>,
    for_watchers: Vec<WatcherEvent>,
) -> AppResult<()> {
    bridge::publish(&remote, events, for_watchers);
    Ok(())
}

pub fn on_page_load<R: tauri::Runtime>(
    webview: &tauri::Webview<R>,
    payload: &tauri::webview::PageLoadPayload<'_>,
) {
    // Only the main window attaches the bridge; an IDE window loading must not drop it.
    if payload.event() == tauri::webview::PageLoadEvent::Started
        && webview.label() == crate::app::window::MAIN_WINDOW
    {
        webview.state::<Remote>().page_loading();
    }
}

#[cfg(test)]
mod tests {
    use super::pick_machine_name;

    #[test]
    fn the_given_name_wins_over_the_device_name_unless_blank() {
        let device = Some("Studio".to_owned());
        assert_eq!(
            pick_machine_name(Some("Demo".into()), device.clone()),
            "Demo"
        );
        assert_eq!(
            pick_machine_name(Some("  ".into()), device.clone()),
            "Studio"
        );
        assert_eq!(pick_machine_name(None, device), "Studio");
        assert_eq!(pick_machine_name(None, None), "Mood Code");
    }
}
