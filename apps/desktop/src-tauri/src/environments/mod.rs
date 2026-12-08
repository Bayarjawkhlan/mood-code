pub(crate) mod config;
pub(crate) mod connection;
pub(crate) mod pairing;
mod socket;

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex, MutexGuard, OnceLock};

use mood_protocol::handshake::{PublicKey, StaticSecret, decode};
use mood_protocol::{Command, Event, Outcome};
use serde::Serialize;
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager, State};

use crate::error::{AppError, AppResult, blocking};
use crate::remote::keys::{self, CLIENT_KEY};
use crate::remote::pairing::fingerprint;
use crate::remote::{machine_name, now_millis};
use config::{EnvironmentsConfig, SavedEnvironment, Via};
use connection::Handle;
use pairing::Probe;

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
    added_at: u64,
    fingerprint: String,
    status: EnvironmentStatus,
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
        event: Event,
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
        let store = keys::store_for(self.data_dir()?, CLIENT_KEY);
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

    fn status(&self, id: &str) -> EnvironmentStatus {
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
        self.send(EnvironmentMessage::Status {
            id: id.to_owned(),
            status,
        });
    }

    fn forward(&self, id: &str, event: Event) {
        self.send(EnvironmentMessage::Event {
            id: id.to_owned(),
            event,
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

    async fn request(&self, id: &str, command: Command) -> Outcome {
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

    fn add(&self, probe: &Probe, device_id: String, address: String) -> AppResult<EnvironmentView> {
        let mut addresses = vec![address];
        for other in &probe.addresses {
            if !addresses.contains(other) {
                addresses.push(other.clone());
            }
        }
        let name = config::clean_name(&probe.machine_name)
            .or_else(|_| config::clean_name(&addresses[0]))?;
        let saved = SavedEnvironment {
            id: uuid::Uuid::new_v4().to_string(),
            name: name.clone(),
            machine_name: name,
            addresses,
            port: probe.port,
            remote_key: probe.key.clone(),
            device_id,
            via: Via::Link,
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
    let key = environments.loaded_key().await?;
    let paired = pairing::pair(
        &probe,
        StaticSecret::from(key.to_bytes()),
        machine_name(),
        environments.app_version(),
    )
    .await?;
    let saving = environments.inner().clone();
    blocking(move || saving.add(&probe, paired.device_id, paired.address)).await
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
) -> AppResult<()> {
    let environments = environments.inner().clone();
    blocking(move || environments.remove(&id)).await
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
pub async fn environment_request(
    environments: State<'_, Environments>,
    id: String,
    command: Command,
) -> AppResult<Outcome> {
    let environments = environments.inner().clone();
    Ok(environments.request(&id, command).await)
}

pub fn shutdown(app: &AppHandle) {
    let environments = app.state::<Environments>();
    if let Ok(handles) = environments.0.handles.lock() {
        for handle in handles.values() {
            let _ = handle.stop.send(true);
        }
    }
}
