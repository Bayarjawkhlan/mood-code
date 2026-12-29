pub(crate) mod config;
pub(crate) mod connection;
pub(crate) mod copies;
pub(crate) mod pairing;
mod socket;
pub(crate) mod ssh;
pub(crate) mod sync;

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex, MutexGuard, OnceLock};

use mood_protocol::handshake::{
    PAIR_SECRET_BYTES, PublicKey, StaticSecret, TOKEN_ID_BYTES, decode, random_bytes,
};
use mood_protocol::{Command, CommandResult, Event, Outcome};
use serde::{Deserialize, Serialize};
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager, State};
use tokio::sync::oneshot;

use crate::error::{AppError, AppResult, blocking};
use crate::remote::grants::hex;
use crate::remote::keys::{self, CLIENT_KEY};
use crate::remote::pairing::fingerprint;
use crate::remote::{Remote, machine_name, now_millis};
use crate::system::keys::store_for;
use config::{EnvironmentsConfig, SavedEnvironment, Via};
use connection::Handle;
use pairing::{Grant, Probe};
use ssh::{Bootstrap, SshHost, SshTarget};

// An SSH session to start the app, the hello and the updater's check, each bounded on its own.
const UPDATE_WAIT: std::time::Duration = std::time::Duration::from_secs(120);
const UNPAIR_WAIT: std::time::Duration = std::time::Duration::from_secs(5);

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(
    tag = "state",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum EnvironmentStatus {
    Connecting,
    Connected {
        app_version: String,
        address: String,
    },
    Offline {
        error: Option<String>,
        retry_at: Option<u64>,
    },
    NeedsUpdate {
        remote_version: String,
        local_version: String,
    },
    // The other app was asked to update itself; this Mac keeps trying until it answers on this version.
    Updating {
        remote_version: String,
    },
    Revoked,
}

impl EnvironmentStatus {
    fn offline(error: impl Into<String>, retry_at: Option<u64>) -> Self {
        Self::Offline {
            error: Some(error.into()),
            retry_at,
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EnvironmentView {
    id: String,
    name: String,
    machine_name: String,
    addresses: Vec<String>,
    port: u16,
    via: Via,
    ssh: Option<SshTarget>,
    added_at: u64,
    fingerprint: String,
    status: EnvironmentStatus,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SshProbe {
    target: SshTarget,
    machine_name: String,
    port: u16,
    key: String,
    fingerprint: String,
    device_fingerprint: String,
    #[serde(default)]
    turned_on: bool,
}

struct NewEnvironment {
    machine_name: String,
    addresses: Vec<String>,
    port: u16,
    key: String,
    device_id: String,
    via: Via,
    ssh: Option<SshTarget>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum EnvironmentMessage {
    Listed {
        environments: Vec<EnvironmentView>,
    },
    Status {
        id: String,
        status: EnvironmentStatus,
    },
    Event {
        id: String,
        event: Box<Event>,
    },
}

#[derive(Default)]
struct Inner {
    app: OnceLock<AppHandle>,
    data_dir: OnceLock<PathBuf>,
    config: Mutex<EnvironmentsConfig>,
    // Held across a whole read, change and save of environments.json.
    saving: Mutex<()>,
    key: Mutex<Option<Arc<StaticSecret>>>,
    statuses: Mutex<HashMap<String, EnvironmentStatus>>,
    handles: Mutex<HashMap<String, Handle>>,
    channel: Mutex<Option<Channel<EnvironmentMessage>>>,
    // The Add dialog's pairing in flight; dropping or firing it abandons that pairing.
    pairing: Mutex<Option<oneshot::Sender<()>>>,
    // Answered by the next session that finds the other app on another version.
    updates: Mutex<HashMap<String, oneshot::Sender<Outcome>>>,
    // One sync at a time per environment and project, so two turns never interleave their manifests.
    syncs: Mutex<HashMap<PathBuf, Arc<tokio::sync::Mutex<()>>>>,
}

#[derive(Clone, Default)]
pub struct Environments(Arc<Inner>);

fn lock<T>(mutex: &Mutex<T>) -> AppResult<MutexGuard<'_, T>> {
    mutex
        .lock()
        .map_err(|_| AppError::msg("Environments are unavailable."))
}

impl Environments {
    pub fn init(&self, app: &AppHandle, data_dir: PathBuf) {
        let _ = self.0.app.set(app.clone());
        app.state::<copies::Copies>().init(&data_dir);
        let loaded = config::load(&data_dir);
        let ids: Vec<String> = loaded
            .environments
            .iter()
            .map(|environment| environment.id.clone())
            .collect();
        if let Ok(mut config) = self.0.config.lock() {
            *config = loaded;
        }
        let _ = self.0.data_dir.set(data_dir);
        for id in ids {
            self.start(&id);
        }
    }

    fn data_dir(&self) -> AppResult<&PathBuf> {
        self.0
            .data_dir
            .get()
            .ok_or_else(|| AppError::msg("Environments are still starting."))
    }

    fn ssh_target(&self, id: &str) -> AppResult<SshTarget> {
        let saved = self
            .saved(id)
            .ok_or_else(|| AppError::msg("That environment was removed."))?;
        match (saved.via, saved.ssh) {
            (Via::Ssh, Some(target)) => Ok(target),
            _ => Err(AppError::msg(format!(
                "Running this Mac's projects on {} needs an SSH connection for now. Add it again over SSH.",
                saved.name
            ))),
        }
    }

    fn sync_lock(&self, state_dir: &std::path::Path) -> AppResult<Arc<tokio::sync::Mutex<()>>> {
        Ok(Arc::clone(
            lock(&self.0.syncs)?
                .entry(state_dir.to_path_buf())
                .or_default(),
        ))
    }

    async fn sync_paths(
        &self,
        app: &AppHandle,
        id: &str,
        project_id: &str,
        root: String,
        remote_dir: String,
    ) -> AppResult<sync::Paths> {
        if !sync::valid_remote_dir(&remote_dir, project_id) {
            return Err(AppError::msg(
                "The other computer's mirror folder has characters syncing does not support yet.",
            ));
        }
        let state_dir = sync::state_dir(self.data_dir()?, id, project_id)?;
        let roots = crate::workspace::fs::known_roots(app)?;
        let root = blocking(move || {
            let root = PathBuf::from(root).canonicalize()?;
            let is_project = roots
                .iter()
                .filter_map(|known| known.canonicalize().ok())
                .any(|known| known == root);
            if is_project {
                Ok(root)
            } else {
                Err(AppError::msg("Only a project's folder can be synced."))
            }
        })
        .await?;
        Ok(sync::Paths {
            root,
            state_dir,
            remote_dir,
        })
    }

    fn config(&self) -> AppResult<EnvironmentsConfig> {
        Ok(lock(&self.0.config)?.clone())
    }

    fn update_config(
        &self,
        change: impl FnOnce(&mut EnvironmentsConfig) -> AppResult<()>,
    ) -> AppResult<EnvironmentsConfig> {
        let data_dir = self.data_dir()?.clone();
        let _saving = lock(&self.0.saving)?;
        let mut next = self.config()?;
        change(&mut next)?;
        config::save(&data_dir, &next)?;
        *lock(&self.0.config)? = next.clone();
        Ok(next)
    }

    fn saved(&self, id: &str) -> Option<SavedEnvironment> {
        self.0.config.lock().ok()?.get(id).cloned()
    }

    fn load_key(&self) -> AppResult<Arc<StaticSecret>> {
        if let Some(key) = self.client_key() {
            return Ok(key);
        }
        let store = store_for(self.data_dir()?, CLIENT_KEY);
        let key = Arc::new(keys::load_or_create(&store)?);
        *lock(&self.0.key)? = Some(Arc::clone(&key));
        Ok(key)
    }

    fn client_key(&self) -> Option<Arc<StaticSecret>> {
        self.0.key.lock().ok()?.clone()
    }

    async fn loaded_key(&self) -> AppResult<Arc<StaticSecret>> {
        let loading = self.clone();
        blocking(move || loading.load_key()).await
    }

    fn app_version(&self) -> String {
        self.0.app.get().map_or_else(
            || env!("CARGO_PKG_VERSION").to_owned(),
            |app| app.package_info().version.to_string(),
        )
    }

    fn send(&self, message: EnvironmentMessage) {
        let Ok(mut channel) = self.0.channel.lock() else {
            return;
        };
        if channel
            .as_ref()
            .is_some_and(|current| current.send(message).is_err())
        {
            *channel = None;
        }
    }

    pub(crate) fn status(&self, id: &str) -> EnvironmentStatus {
        self.0
            .statuses
            .lock()
            .ok()
            .and_then(|statuses| statuses.get(id).cloned())
            .unwrap_or(EnvironmentStatus::Connecting)
    }

    fn set_status(&self, id: &str, status: EnvironmentStatus) {
        if let Ok(mut statuses) = self.0.statuses.lock() {
            if statuses.get(id) == Some(&status) {
                return;
            }
            statuses.insert(id.to_owned(), status.clone());
        }
        if !matches!(status, EnvironmentStatus::Connected { .. })
            && let Some(app) = self.0.app.get()
        {
            app.state::<Remote>().relay_offline(id);
        }
        self.send(EnvironmentMessage::Status {
            id: id.to_owned(),
            status,
        });
    }

    fn forward(&self, id: &str, event: Event) {
        if let Some(app) = self.0.app.get() {
            match &event {
                Event::TerminalOutput { terminal_id, data } => {
                    app.state::<Remote>().relay_output(id, terminal_id, data);
                }
                Event::TerminalExited { terminal_id, code } => {
                    app.state::<Remote>().relay_exited(id, terminal_id, *code);
                }
                _ => {}
            }
        }
        self.send(EnvironmentMessage::Event {
            id: id.to_owned(),
            event: Box::new(event),
        });
    }

    fn start(&self, id: &str) {
        let handle = connection::spawn(self.clone(), id.to_owned());
        if let Ok(mut handles) = self.0.handles.lock()
            && let Some(old) = handles.insert(id.to_owned(), handle)
        {
            let _ = old.stop.send(true);
        }
    }

    fn view(&self, saved: &SavedEnvironment) -> EnvironmentView {
        let fingerprint = decode::<32>(&saved.remote_key)
            .map(|key| fingerprint(PublicKey::from(key).as_bytes()))
            .unwrap_or_default();
        EnvironmentView {
            id: saved.id.clone(),
            name: saved.name.clone(),
            machine_name: saved.machine_name.clone(),
            addresses: saved.addresses.clone(),
            port: saved.port,
            via: saved.via,
            ssh: saved.ssh.clone(),
            added_at: saved.added_at,
            fingerprint,
            status: self.status(&saved.id),
        }
    }

    fn list(&self) -> AppResult<Vec<EnvironmentView>> {
        Ok(self
            .config()?
            .environments
            .iter()
            .map(|saved| self.view(saved))
            .collect())
    }

    fn listed(&self) {
        if let Ok(environments) = self.list() {
            self.send(EnvironmentMessage::Listed { environments });
        }
    }

    pub(crate) fn take_update_request(&self, id: &str) -> Option<oneshot::Sender<Outcome>> {
        self.0.updates.lock().ok()?.remove(id)
    }

    async fn update(&self, id: &str) -> AppResult<Option<String>> {
        let saved = self
            .saved(id)
            .ok_or_else(|| AppError::msg("That environment was removed."))?;
        if saved.via != Via::Ssh {
            return Err(AppError::msg(format!(
                "Update Mood Code on {} there; this Mac can start it only over SSH.",
                saved.name
            )));
        }
        if !matches!(self.status(id), EnvironmentStatus::NeedsUpdate { .. }) {
            return Err(AppError::msg(format!(
                "{} is not waiting for an update.",
                saved.name
            )));
        }
        let (reply, answer) = oneshot::channel();
        lock(&self.0.updates)?.insert(id.to_owned(), reply);
        self.reconnect(id);
        let outcome = tokio::time::timeout(UPDATE_WAIT, answer).await;
        lock(&self.0.updates)?.remove(id);
        match outcome {
            Ok(Ok(Outcome::Ok { result })) => match *result {
                CommandResult::AppUpdate { version } => Ok(version),
                _ => Err(AppError::msg(
                    "The other computer did not answer the update.",
                )),
            },
            Ok(Ok(Outcome::Error { error })) => Err(AppError::msg(error.message)),
            Ok(Err(_)) | Err(_) => Err(AppError::msg(format!(
                "{} did not answer in time.",
                saved.name
            ))),
        }
    }

    pub(crate) async fn request(&self, id: &str, command: Command) -> Outcome {
        let Some(saved) = self.saved(id) else {
            return connection::offline("That environment was removed.");
        };
        if !matches!(self.status(id), EnvironmentStatus::Connected { .. }) {
            return connection::offline(format!("{} is offline.", saved.name));
        }
        let sender = self
            .0
            .handles
            .lock()
            .ok()
            .and_then(|handles| handles.get(id).map(|handle| handle.requests.clone()));
        let Some(sender) = sender else {
            return connection::offline(format!("{} is offline.", saved.name));
        };
        connection::request(sender, command, &saved.name).await
    }

    fn add(&self, new: NewEnvironment) -> AppResult<EnvironmentView> {
        let name = config::clean_name(&new.machine_name)
            .or_else(|_| config::clean_name(new.addresses.first().map_or("", String::as_str)))
            .or_else(|_| {
                config::clean_name(new.ssh.as_ref().map_or("", |target| target.host.as_str()))
            })?;
        let saved = SavedEnvironment {
            id: uuid::Uuid::new_v4().to_string(),
            name: name.clone(),
            machine_name: name,
            addresses: new.addresses,
            port: new.port,
            remote_key: new.key,
            device_id: new.device_id,
            via: new.via,
            ssh: new.ssh,
            added_at: now_millis(),
        };
        self.update_config(|config| {
            config.environments.push(saved.clone());
            Ok(())
        })?;
        self.start(&saved.id);
        self.listed();
        Ok(self.view(&saved))
    }

    // A newer attempt or Cancel ends this one; a pairing that finishes after either is never saved.
    async fn cancellable<T>(&self, work: impl Future<Output = AppResult<T>>) -> AppResult<T> {
        let (cancel, cancelled) = oneshot::channel();
        *lock(&self.0.pairing)? = Some(cancel);
        let result = tokio::select! {
            result = work => result,
            _ = cancelled => return Err(AppError::msg("Pairing was cancelled.")),
        };
        if lock(&self.0.pairing)?.take().is_none() {
            return Err(AppError::msg("Pairing was cancelled."));
        }
        result
    }

    fn cancel_pairing(&self) {
        if let Ok(mut pairing) = self.0.pairing.lock()
            && let Some(cancel) = pairing.take()
        {
            let _ = cancel.send(());
        }
    }

    fn device_fingerprint(&self, key: &StaticSecret) -> String {
        fingerprint(PublicKey::from(key).as_bytes())
    }

    fn rename(&self, id: &str, name: &str) -> AppResult<()> {
        let name = config::clean_name(name)?;
        self.update_config(|config| {
            let environment = config
                .environments
                .iter_mut()
                .find(|environment| environment.id == id)
                .ok_or_else(|| AppError::msg("That environment was removed."))?;
            environment.name = name;
            Ok(())
        })?;
        self.listed();
        Ok(())
    }

    // Best effort: an offline environment keeps trusting this computer until it is revoked there.
    async fn unpair(&self, id: &str) -> bool {
        let request = self.request(id, Command::DesktopUnpair);
        matches!(
            tokio::time::timeout(UNPAIR_WAIT, request).await,
            Ok(Outcome::Ok { .. })
        )
    }

    fn remove(&self, id: &str) -> AppResult<()> {
        self.update_config(|config| {
            config
                .environments
                .retain(|environment| environment.id != id);
            Ok(())
        })?;
        if let Some(handle) = lock(&self.0.handles)?.remove(id) {
            let _ = handle.stop.send(true);
        }
        lock(&self.0.statuses)?.remove(id);
        self.listed();
        Ok(())
    }

    fn reconnect(&self, id: &str) {
        if let Ok(handles) = self.0.handles.lock()
            && let Some(handle) = handles.get(id)
        {
            handle.poke.notify_one();
        }
    }
}

#[tauri::command]
pub async fn environments_list(
    environments: State<'_, Environments>,
) -> AppResult<Vec<EnvironmentView>> {
    environments.list()
}

#[tauri::command]
pub async fn environments_attach(
    environments: State<'_, Environments>,
    on_message: Channel<EnvironmentMessage>,
) -> AppResult<Vec<EnvironmentView>> {
    *lock(&environments.0.channel)? = Some(on_message);
    environments.list()
}

#[tauri::command]
pub async fn environment_probe(
    environments: State<'_, Environments>,
    host: String,
    code: String,
) -> AppResult<Probe> {
    let target = pairing::parse_input(&host, &code, now_millis())?;
    let key = environments.loaded_key().await?;
    pairing::probe(target, &key).await
}

#[tauri::command]
pub async fn environment_pair(
    environments: State<'_, Environments>,
    probe: Probe,
) -> AppResult<EnvironmentView> {
    let environments = environments.inner().clone();
    let key = environments.loaded_key().await?;
    let probe = Probe {
        addresses: pairing::clean_addresses(&probe.addresses)?,
        ..probe
    };
    let work = pairing::pair(
        &probe,
        StaticSecret::clone(&key),
        machine_name(),
        environments.app_version(),
    );
    let paired = environments.cancellable(work).await?;
    let mut addresses = vec![paired.address];
    for other in &probe.addresses {
        if !addresses.contains(other) {
            addresses.push(other.clone());
        }
    }
    let new = NewEnvironment {
        machine_name: probe.machine_name,
        addresses,
        port: probe.port,
        key: probe.key,
        device_id: paired.device_id,
        via: Via::Link,
        ssh: None,
    };
    blocking(move || environments.add(new)).await
}

#[tauri::command]
pub async fn environment_pair_cancel(environments: State<'_, Environments>) -> AppResult<()> {
    environments.cancel_pairing();
    Ok(())
}

#[tauri::command]
pub async fn environment_ssh_hosts(app: AppHandle) -> AppResult<Vec<SshHost>> {
    let home = app.path().home_dir()?;
    blocking(move || Ok(ssh::read_hosts(&home))).await
}

#[tauri::command]
pub async fn environment_ssh_probe(
    environments: State<'_, Environments>,
    host: String,
    user: String,
    port: Option<u16>,
) -> AppResult<SshProbe> {
    let environments = environments.inner().clone();
    let target = ssh::clean_target(&host, &user, port)?;
    let key = environments.loaded_key().await?;
    let listening = environments
        .cancellable(ssh::bootstrap(&target, &Bootstrap::Status))
        .await?;
    let remote = decode::<32>(&listening.key)
        .map_err(|_| AppError::msg("The other computer's key could not be read."))?;
    Ok(SshProbe {
        target,
        machine_name: listening.name,
        port: listening.port,
        key: listening.key,
        fingerprint: fingerprint(&remote),
        device_fingerprint: environments.device_fingerprint(&key),
        turned_on: listening.turned_on,
    })
}

// The key read over SSH when the user checked it must still be the key that answers through the tunnel.
#[tauri::command]
pub async fn environment_ssh_pair(
    environments: State<'_, Environments>,
    probe: SshProbe,
) -> AppResult<EnvironmentView> {
    let environments = environments.inner().clone();
    let key = environments.loaded_key().await?;
    let token_id =
        random_bytes::<TOKEN_ID_BYTES>().map_err(|error| AppError::msg(error.to_string()))?;
    let pair_secret =
        random_bytes::<PAIR_SECRET_BYTES>().map_err(|error| AppError::msg(error.to_string()))?;
    let (token_hex, secret_hex) = (hex(&token_id[..]), hex(&pair_secret[..]));
    let target = ssh::clean_target(
        &probe.target.host,
        probe.target.user.as_deref().unwrap_or(""),
        probe.target.port,
    )?;
    let device_name = machine_name();
    let app_version = environments.app_version();
    let work = async {
        let mode = Bootstrap::Grant {
            token_hex: &token_hex,
            secret_hex: &secret_hex,
        };
        let listening = ssh::bootstrap(&target, &mode).await?;
        if listening.key != probe.key {
            return Err(AppError::msg(
                "The other computer's key changed since you checked it. Start again.",
            ));
        }
        let tunnel = ssh::open_tunnel(&target, listening.port).await?;
        let grant = Grant {
            token_id: *token_id,
            pair_secret,
        };
        let paired = pairing::pair_at(
            &["127.0.0.1".to_owned()],
            tunnel.port,
            &probe.key,
            grant,
            StaticSecret::clone(&key),
            device_name,
            app_version,
        )
        .await?;
        Ok((paired, listening.port))
    };
    let (paired, port) = environments.cancellable(work).await?;
    let new = NewEnvironment {
        machine_name: probe.machine_name,
        addresses: Vec::new(),
        port,
        key: probe.key,
        device_id: paired.device_id,
        via: Via::Ssh,
        ssh: Some(target),
    };
    blocking(move || environments.add(new)).await
}

#[tauri::command]
pub async fn environment_rename(
    environments: State<'_, Environments>,
    id: String,
    name: String,
) -> AppResult<()> {
    let environments = environments.inner().clone();
    blocking(move || environments.rename(&id, &name)).await
}

#[tauri::command]
pub async fn environment_remove(
    environments: State<'_, Environments>,
    id: String,
) -> AppResult<bool> {
    let environments = environments.inner().clone();
    let unpaired = environments.unpair(&id).await;
    blocking(move || environments.remove(&id)).await?;
    Ok(unpaired)
}

#[tauri::command]
pub async fn environment_reconnect(
    environments: State<'_, Environments>,
    id: String,
) -> AppResult<()> {
    environments.reconnect(&id);
    Ok(())
}

#[tauri::command]
pub async fn environment_update(
    environments: State<'_, Environments>,
    id: String,
) -> AppResult<Option<String>> {
    let environments = environments.inner().clone();
    environments.update(&id).await
}

#[tauri::command]
pub async fn environment_request(
    environments: State<'_, Environments>,
    id: String,
    command: Command,
) -> AppResult<Outcome> {
    let environments = environments.inner().clone();
    Ok(environments.request(&id, command).await)
}

#[tauri::command]
#[allow(
    clippy::too_many_arguments,
    reason = "each is one field of the sync request from the web view"
)]
pub async fn environment_sync_out(
    app: AppHandle,
    environments: State<'_, Environments>,
    id: String,
    project_id: String,
    root: String,
    remote_dir: String,
    env_files: bool,
    turn_id: String,
) -> AppResult<sync::SyncOutReport> {
    let environments = environments.inner().clone();
    let target = environments.ssh_target(&id)?;
    let paths = environments
        .sync_paths(&app, &id, &project_id, root, remote_dir)
        .await?;
    let guard = environments.sync_lock(&paths.state_dir)?;
    let _held = guard.lock().await;
    sync::sync_out(&target, &paths, env_files, &turn_id).await
}

#[tauri::command]
#[allow(
    clippy::too_many_arguments,
    reason = "each is one field of the sync request from the web view"
)]
pub async fn environment_sync_back(
    app: AppHandle,
    environments: State<'_, Environments>,
    id: String,
    project_id: String,
    root: String,
    remote_dir: String,
    env_files: bool,
    turn_id: String,
) -> AppResult<sync::SyncBackReport> {
    let environments = environments.inner().clone();
    let target = environments.ssh_target(&id)?;
    let paths = environments
        .sync_paths(&app, &id, &project_id, root, remote_dir)
        .await?;
    let guard = environments.sync_lock(&paths.state_dir)?;
    let _held = guard.lock().await;
    sync::sync_back(&target, &paths, env_files, &turn_id).await
}

#[tauri::command]
pub async fn environment_sync_abandon(
    environments: State<'_, Environments>,
    id: String,
    project_id: String,
    turn_id: String,
) -> AppResult<()> {
    let environments = environments.inner().clone();
    let state_dir = sync::state_dir(environments.data_dir()?, &id, &project_id)?;
    let guard = environments.sync_lock(&state_dir)?;
    let _held = guard.lock().await;
    blocking(move || sync::abandon(&state_dir, &turn_id)).await
}

pub fn shutdown(app: &AppHandle) {
    let environments = app.state::<Environments>();
    if let Ok(handles) = environments.0.handles.lock() {
        for handle in handles.values() {
            let _ = handle.stop.send(true);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn a_cancelled_pairing_never_returns_its_result() {
        let environments = Environments::default();
        let (allow, allowed) = oneshot::channel::<()>();
        let waiting = environments.clone();
        let pairing = tokio::spawn(async move {
            waiting
                .cancellable(async {
                    let _ = allowed.await;
                    Ok("paired")
                })
                .await
        });
        while lock(&environments.0.pairing).unwrap().is_none() {
            tokio::task::yield_now().await;
        }
        environments.cancel_pairing();
        let _ = allow.send(());
        assert!(pairing.await.unwrap().is_err());

        let finished = environments.cancellable(async { Ok("paired") }).await;
        assert_eq!(finished.unwrap(), "paired");
        assert!(lock(&environments.0.pairing).unwrap().is_none());
    }

    #[tokio::test]
    async fn a_pairing_that_finished_as_cancel_was_pressed_is_dropped() {
        let environments = Environments::default();
        let canceller = environments.clone();
        let result = environments
            .cancellable(async move {
                canceller.cancel_pairing();
                Ok("paired")
            })
            .await;
        assert!(result.is_err());
    }
}
