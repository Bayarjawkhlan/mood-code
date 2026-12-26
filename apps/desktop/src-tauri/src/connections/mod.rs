mod http;
pub mod linear;
mod record;
pub mod slack;

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex, MutexGuard};

use mood_protocol::handshake::Zeroizing;
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{AppHandle, Emitter, State};
use tokio::sync::watch;

use crate::error::{AppError, AppResult, blocking};
use crate::system::keys::{KeyName, KeyStore, store_for};
use linear::api::Linear;
use record::{Account, Record, Records};

const CHANGED_EVENT: &str = "connections-changed";
const KEY_MAX_CHARS: usize = 512;
// The last contact changes with every request; a crash may lose this much of it.
const SAVE_CONTACT_AFTER_MS: i64 = 5 * 60_000;

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Hash)]
#[serde(rename_all = "camelCase")]
pub enum Service {
    Linear,
    Slack,
}

struct Slot {
    id: &'static str,
    // How the service begins such a key, where it does. Two tokens side by side are easily swapped.
    begins: &'static str,
    key: KeyName,
}

const LINEAR_SLOTS: &[Slot] = &[Slot {
    id: "apiKey",
    begins: "",
    key: KeyName {
        service: "Mood Code connections",
        account: "linear/api-key",
        file: "linear-key",
        what: "the Linear key",
    },
}];

const SLACK_APP: usize = 0;
const SLACK_BOT: usize = 1;

const SLACK_SLOTS: &[Slot] = &[
    Slot {
        id: "appToken",
        begins: "xapp-",
        key: KeyName {
            service: "Mood Code connections",
            account: "slack/app-token",
            file: "slack-app-token",
            what: "the app-level token of Slack",
        },
    },
    Slot {
        id: "botToken",
        begins: "xoxb-",
        key: KeyName {
            service: "Mood Code connections",
            account: "slack/bot-token",
            file: "slack-bot-token",
            what: "the bot token of Slack",
        },
    },
];

impl Service {
    const ALL: &[Self] = &[Self::Linear, Self::Slack];

    fn id(self) -> &'static str {
        match self {
            Self::Linear => "linear",
            Self::Slack => "slack",
        }
    }

    pub fn name(self) -> &'static str {
        match self {
            Self::Linear => "Linear",
            Self::Slack => "Slack",
        }
    }

    // Everything the user pastes for it. All of it is there, or the service is not connected.
    fn slots(self) -> &'static [Slot] {
        match self {
            Self::Linear => LINEAR_SLOTS,
            Self::Slack => SLACK_SLOTS,
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub enum Failure {
    // The key is wrong, or was right once and is revoked.
    Refused,
    // Unix milliseconds.
    Limited { until: i64 },
    // What was asked about is not there, or the service does not let its app see it.
    NotThere(String),
    // The service may have done what it was asked and only its answer is missing.
    Unsure(String),
    // Nothing was done.
    Other(String),
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ConnectionStatus {
    service: Service,
    account: Account,
    last_contact_at: Option<i64>,
    refused_at: Option<i64>,
    waits_until: Option<i64>,
    // Why the last request failed, when neither the key nor a limit was the reason.
    problem: Option<String>,
}

// `at` is the moment on `Inner::clock` it was learned: an answer to an older request says nothing about it.
#[derive(Default)]
struct Trouble {
    waits: Option<Learned<i64>>,
    problem: Option<Learned<String>>,
    // When `Record::refused_at` was set, if that was since the start.
    refused_at: u64,
}

struct Learned<T> {
    value: T,
    at: u64,
}

impl Trouble {
    fn forget_before(&mut self, began: u64) {
        self.waits.take_if(|waits| waits.at < began);
        self.problem.take_if(|problem| problem.at < began);
    }
}

#[derive(Clone, Copy)]
struct Began {
    at: u64,
    // The change that brought the key it asks with.
    change: u64,
}

#[derive(Default)]
struct Inner {
    data_dir: Option<PathBuf>,
    app: Option<AppHandle>,
    records: Records,
    saved_contact_at: HashMap<Service, i64>,
    trouble: HashMap<Service, Trouble>,
    clock: u64,
    // When the connect or disconnect that holds now was asked for. An older one that ends later is dropped, and an
    // answer to an older key says nothing about the one that is there now.
    changed: HashMap<Service, u64>,
}

#[derive(Clone)]
pub struct Connections {
    inner: Arc<Mutex<Inner>>,
    // Held from the first key that is written or deleted until the record says so. Always taken before `inner`.
    changing: Arc<Mutex<()>>,
    // Goes up with every connect, disconnect, refused key and key that works again.
    moved: watch::Sender<u64>,
    linear_endpoint: String,
    slack: slack::Place,
    stores: fn(&std::path::Path, KeyName) -> KeyStore,
}

impl Default for Connections {
    fn default() -> Self {
        Self {
            inner: Arc::default(),
            changing: Arc::default(),
            moved: watch::Sender::new(0),
            linear_endpoint: linear::api::ENDPOINT.into(),
            slack: slack::Place::default(),
            stores: store_for,
        }
    }
}

pub(crate) fn now_ms() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

#[cfg(test)]
impl Connections {
    // With every address on this computer and the keys in a folder of the test.
    pub fn local(dir: &std::path::Path, linear: String, slack: String) -> Self {
        let connections = Self {
            linear_endpoint: linear,
            slack: slack::Place {
                base: slack,
                is_local: true,
            },
            stores: KeyStore::file,
            ..Self::default()
        };
        connections.lock().unwrap().data_dir = Some(dir.into());
        connections
    }
}

fn minutes(until: i64, now: i64) -> i64 {
    ((until - now).max(0) + 59_999) / 60_000
}

pub(crate) fn told(service: Service, failure: Failure, now: i64) -> AppError {
    let name = service.name();
    AppError::msg(match failure {
        Failure::Refused => format!(
            "{name} does not accept the key any more. Paste a new one under Settings → Services."
        ),
        Failure::Limited { until } => {
            format!(
                "{name} asked Mood Code to wait. Try again in {} min.",
                minutes(until, now)
            )
        }
        Failure::NotThere(text) | Failure::Unsure(text) | Failure::Other(text) => text,
    })
}

// Something went wrong before the service was asked.
fn of_mood_code(error: AppError) -> Failure {
    Failure::Other(error.to_string())
}

// A pasted key ends up in a header, so whatever could not stand in one is refused before it is used or kept.
fn clean_key(service: Service, slot: &Slot, raw: &str) -> AppResult<Zeroizing<String>> {
    let key = raw.trim();
    let is_key = !key.is_empty()
        && key.len() <= KEY_MAX_CHARS
        && key.bytes().all(|byte| byte.is_ascii_graphic());
    if !is_key {
        let name = service.name();
        return Err(AppError::msg(format!("This is not a {name} key.")));
    }
    if !key.starts_with(slot.begins) {
        return Err(AppError::msg(format!(
            "That is not {}: it begins with {}.",
            slot.key.what, slot.begins
        )));
    }
    Ok(Zeroizing::new(key.to_string()))
}

fn clean_keys(
    service: Service,
    mut raw: HashMap<String, Zeroizing<String>>,
) -> AppResult<Vec<(&'static Slot, Zeroizing<String>)>> {
    service
        .slots()
        .iter()
        .map(|slot| {
            let text = raw.remove(slot.id).unwrap_or_default();
            Ok((slot, clean_key(service, slot, &text)?))
        })
        .collect()
}

impl Connections {
    pub fn init(&self, app: &AppHandle, data_dir: PathBuf) {
        if let Ok(mut inner) = self.lock() {
            inner.records = Records::load(&data_dir);
            inner.data_dir = Some(data_dir);
            inner.app = Some(app.clone());
            inner.tell();
        }
        let this = self.clone();
        tauri::async_runtime::spawn(async move {
            if let Err(error) = blocking(move || this.find_keys()).await {
                eprintln!("Could not look for the keys of the connections: {error}");
            }
        });
    }

    // A key whose record is gone or damaged still has to be on the list, or nobody could delete it.
    fn find_keys(&self) -> AppResult<()> {
        let _changing = self.start_changing()?;
        for service in Service::ALL {
            if self.lock()?.records.get(*service).is_some() {
                continue;
            }
            for slot in service.slots() {
                if self.key_store(slot)?.exists()? {
                    let mut inner = self.lock()?;
                    inner.records.set(*service, Record::found());
                    inner.tell();
                    break;
                }
            }
        }
        Ok(())
    }

    fn start_changing(&self) -> AppResult<MutexGuard<'_, ()>> {
        self.changing
            .lock()
            .map_err(|_| AppError::msg("The connections are locked"))
    }

    fn lock(&self) -> AppResult<MutexGuard<'_, Inner>> {
        self.inner
            .lock()
            .map_err(|_| AppError::msg("The connections are locked"))
    }

    fn key_store(&self, slot: &Slot) -> AppResult<KeyStore> {
        let inner = self.lock()?;
        let dir = inner
            .data_dir
            .as_deref()
            .ok_or_else(|| AppError::msg("The connections are not ready yet"))?;
        Ok((self.stores)(dir, slot.key))
    }

    async fn read_key(&self, slot: &'static Slot) -> AppResult<Option<Zeroizing<String>>> {
        let store = self.key_store(slot)?;
        blocking(move || store.read()).await
    }

    pub fn list(&self) -> AppResult<Vec<ConnectionStatus>> {
        let inner = self.lock()?;
        let now = now_ms();
        Ok(Service::ALL
            .iter()
            .filter_map(|service| {
                let record = inner.records.get(*service)?;
                let trouble = inner.trouble.get(service);
                Some(ConnectionStatus {
                    service: *service,
                    account: record.account.clone(),
                    last_contact_at: record.last_contact_at,
                    refused_at: record.refused_at,
                    waits_until: trouble
                        .and_then(|trouble| Some(trouble.waits.as_ref()?.value))
                        .filter(|until| *until > now),
                    problem: trouble
                        .and_then(|trouble| Some(trouble.problem.as_ref()?.value.clone())),
                })
            })
            .collect())
    }

    // Every request of a service goes through here, so a refused key is not tried again on its own and a limit is kept.
    async fn ask<T, Asked: Future<Output = Result<T, Failure>>>(
        &self,
        service: Service,
        slot: &'static Slot,
        is_test: bool,
        call: impl FnOnce(Zeroizing<String>) -> Asked,
    ) -> Result<T, Failure> {
        let began = self.may_ask(service, is_test)?;
        let key = self.read_key(slot).await.map_err(of_mood_code)?;
        let answer = match key {
            Some(key) => call(key).await,
            // Somebody deleted it in the keychain.
            None => Err(Failure::Refused),
        };
        let failure = answer.as_ref().err().cloned();
        let this = self.clone();
        if let Err(error) = blocking(move || this.note(service, began, failure.as_ref())).await {
            eprintln!("Could not save what is known about a connection: {error}");
        }
        answer
    }

    async fn ask_linear<T: DeserializeOwned>(
        &self,
        query: &str,
        variables: Value,
        is_test: bool,
    ) -> AppResult<T> {
        let endpoint = self.linear_endpoint.clone();
        self.ask(Service::Linear, &LINEAR_SLOTS[0], is_test, |key| async {
            Linear::new(endpoint, key)?.ask(query, variables).await
        })
        .await
        .map_err(|failure| told(Service::Linear, failure, now_ms()))
    }

    // Which connect or disconnect holds now. What was read with an older one says nothing about it.
    pub fn change(&self, service: Service) -> u64 {
        self.lock().map_or(0, |inner| inner.change_of(service))
    }

    pub fn is_connected(&self, service: Service) -> bool {
        self.lock()
            .is_ok_and(|inner| inner.records.get(service).is_some())
    }

    pub fn is_usable(&self, service: Service) -> bool {
        self.lock().is_ok_and(|inner| {
            let record = inner.records.get(service);
            record.is_some_and(|record| record.refused_at.is_none())
        })
    }

    pub fn waits_until(&self, service: Service) -> Option<i64> {
        let inner = self.lock().ok()?;
        let until = inner.trouble.get(&service)?.waits.as_ref()?.value;
        (until > now_ms()).then_some(until)
    }

    pub fn watch(&self) -> watch::Receiver<u64> {
        self.moved.subscribe()
    }

    fn has_moved(&self) {
        self.moved.send_modify(|count| *count += 1);
    }

    fn may_ask(&self, service: Service, is_test: bool) -> Result<Began, Failure> {
        let mut inner = self.lock().map_err(of_mood_code)?;
        let now = now_ms();
        let record = inner
            .records
            .get(service)
            .ok_or_else(|| Failure::Other(format!("{} is not connected.", service.name())))?;
        if record.refused_at.is_some() && !is_test {
            return Err(Failure::Refused);
        }
        let waits = inner
            .trouble
            .get(&service)
            .and_then(|trouble| Some(trouble.waits.as_ref()?.value));
        match waits {
            Some(until) if until > now => Err(Failure::Limited { until }),
            _ => Ok(Began {
                at: inner.tick(),
                change: inner.change_of(service),
            }),
        }
    }

    fn note(&self, service: Service, began: Began, failure: Option<&Failure>) -> AppResult<()> {
        let mut guard = self.lock()?;
        let inner = &mut *guard;
        if inner.change_of(service) != began.change {
            return Ok(());
        }
        let now = now_ms();
        let at = inner.tick();
        let trouble = inner.trouble.entry(service).or_default();
        trouble.forget_before(began.at);
        let Some(record) = inner.records.get_mut(service) else {
            return Ok(());
        };
        let refused_before = record.refused_at;
        match failure {
            None if trouble.refused_at < began.at => record.refused_at = None,
            None => {}
            Some(Failure::Refused) => {
                record.refused_at = Some(refused_before.unwrap_or(now));
                trouble.refused_at = at;
            }
            Some(Failure::Limited { until }) => {
                let known = trouble.waits.as_ref().map_or(0, |waits| waits.value);
                trouble.waits = Some(Learned {
                    value: known.max(*until),
                    at,
                });
            }
            // The service did answer.
            Some(Failure::NotThere(_)) => {}
            Some(Failure::Unsure(text) | Failure::Other(text)) => {
                trouble.problem = Some(Learned {
                    value: text.clone(),
                    at,
                });
            }
        }
        if !matches!(failure, Some(Failure::Unsure(_) | Failure::Other(_))) {
            record.last_contact_at = Some(now);
        }
        if record.refused_at != refused_before {
            self.has_moved();
        }
        let is_old = inner
            .saved_contact_at
            .get(&service)
            .is_none_or(|at| now - at >= SAVE_CONTACT_AFTER_MS);
        if is_old || record.refused_at != refused_before {
            inner.saved_contact_at.insert(service, now);
            inner.save()?;
        }
        inner.tell();
        Ok(())
    }

    pub async fn connect(
        &self,
        service: Service,
        raw: HashMap<String, Zeroizing<String>>,
    ) -> AppResult<()> {
        let keys = clean_keys(service, raw)?;
        let asked_at = self.lock()?.tick();
        let account = match service {
            Service::Linear => {
                let key = keys[0].1.clone();
                match Linear::new(self.linear_endpoint.clone(), key) {
                    Ok(linear) => linear::account_of(&linear).await,
                    Err(failure) => Err(failure),
                }
            }
            Service::Slack => slack::account_of(&self.slack, &keys).await,
        }
        .map_err(|failure| match failure {
            Failure::Refused => {
                let name = service.name();
                AppError::msg(format!(
                    "{name} does not accept this key. Copy all of it, and check that it was not revoked."
                ))
            }
            other => told(service, other, now_ms()),
        })?;
        let this = self.clone();
        blocking(move || {
            let _changing = this.start_changing()?;
            if this.lock()?.change_of(service) > asked_at {
                let name = service.name();
                return Err(AppError::msg(format!(
                    "This key was not saved, because {name} was connected or disconnected again while it was checked."
                )));
            }
            for (slot, key) in &keys {
                this.key_store(slot)?.write(key)?;
            }
            this.put(service, asked_at, Some(Record::new(account, now_ms())))
        })
        .await
    }

    pub async fn disconnect(&self, service: Service) -> AppResult<()> {
        let asked_at = self.lock()?.tick();
        let this = self.clone();
        blocking(move || {
            let _changing = this.start_changing()?;
            if this.lock()?.change_of(service) > asked_at {
                return Ok(());
            }
            for slot in service.slots() {
                this.key_store(slot)?.delete()?;
            }
            this.put(service, asked_at, None)
        })
        .await
    }

    fn put(&self, service: Service, asked_at: u64, record: Option<Record>) -> AppResult<()> {
        let mut inner = self.lock()?;
        inner.changed.insert(service, asked_at);
        inner.trouble.remove(&service);
        inner.saved_contact_at.remove(&service);
        match record {
            Some(record) => inner.records.set(service, record),
            None => inner.records.remove(service),
        }
        inner.tell();
        self.has_moved();
        inner.save()
    }

    async fn test(&self, service: Service) -> AppResult<()> {
        let change = self.lock()?.change_of(service);
        let account = match service {
            Service::Linear => linear::test(self).await?,
            Service::Slack => slack::test(self).await?,
        };
        let this = self.clone();
        blocking(move || {
            let mut inner = this.lock()?;
            if inner.change_of(service) != change {
                return Ok(());
            }
            if let Some(record) = inner.records.get_mut(service) {
                record.account = account;
                record.is_found = false;
            }
            inner.tell();
            inner.save()
        })
        .await
    }
}

impl Inner {
    fn tick(&mut self) -> u64 {
        self.clock += 1;
        self.clock
    }

    fn change_of(&self, service: Service) -> u64 {
        self.changed.get(&service).copied().unwrap_or_default()
    }

    fn save(&self) -> AppResult<()> {
        match &self.data_dir {
            Some(dir) => self.records.save(dir),
            None => Ok(()),
        }
    }

    fn tell(&self) {
        if let Some(app) = &self.app {
            let _ = app.emit(CHANGED_EVENT, ());
        }
    }
}

#[tauri::command]
pub async fn connections_list(
    connections: State<'_, Connections>,
) -> AppResult<Vec<ConnectionStatus>> {
    connections.list()
}

// Keys only ever go this way. No command, event or error hands one back.
#[tauri::command]
pub async fn connection_connect(
    connections: State<'_, Connections>,
    service: Service,
    keys: HashMap<String, String>,
) -> AppResult<()> {
    let keys = keys
        .into_iter()
        .map(|(slot, key)| (slot, Zeroizing::new(key)))
        .collect();
    connections.connect(service, keys).await
}

#[tauri::command]
pub async fn connection_test(
    connections: State<'_, Connections>,
    service: Service,
) -> AppResult<()> {
    connections.test(service).await
}

#[tauri::command]
pub async fn connection_disconnect(
    connections: State<'_, Connections>,
    service: Service,
) -> AppResult<()> {
    connections.disconnect(service).await
}

#[cfg(test)]
mod tests;
