use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tauri::State;

use crate::agents::provider::{Capabilities, Runtime, provider};
use crate::agents::{AgentKind, InstanceRef};
use crate::error::{AppError, AppResult, blocking};

const FILE: &str = "providers.json";
const VERSION: u64 = 1;
const VERSION_TIMEOUT: Duration = Duration::from_secs(10);

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct EnvVar {
    pub name: String,
    // Null for a secret: its value lives in the macOS keychain, never in this file.
    pub value: Option<String>,
    #[serde(default)]
    pub secret: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct CustomModel {
    pub id: String,
    pub display_name: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct ModelPrefs {
    pub favorites: Vec<String>,
    // Model ids in the owner's order; models not listed follow in the CLI's order.
    pub order: Vec<String>,
    pub hidden: Vec<String>,
    pub custom: Vec<CustomModel>,
}

fn yes() -> bool {
    true
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Instance {
    pub id: String,
    pub kind: AgentKind,
    pub display_name: String,
    #[serde(default)]
    pub color: Option<String>,
    #[serde(default = "yes")]
    pub enabled: bool,
    #[serde(default)]
    pub binary_path: Option<String>,
    #[serde(default)]
    pub config_dir: Option<String>,
    #[serde(default)]
    pub launch_args: Vec<String>,
    #[serde(default)]
    pub env: Vec<EnvVar>,
    #[serde(default)]
    pub models: ModelPrefs,
    #[serde(default = "yes")]
    pub usage_access: bool,
}

impl Instance {
    fn default_for(kind: AgentKind) -> Self {
        Self {
            id: format!("{}:default", kind.id()),
            kind,
            display_name: provider(kind).label().to_string(),
            color: None,
            enabled: true,
            binary_path: None,
            config_dir: None,
            launch_args: Vec::new(),
            env: Vec::new(),
            models: ModelPrefs::default(),
            usage_access: true,
        }
    }

    pub fn reference(&self) -> InstanceRef {
        InstanceRef {
            provider: self.kind,
            config_dir: self.config_dir.clone(),
            instance_id: Some(self.id.clone()),
        }
    }
}

#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct InstanceDraft {
    pub kind: AgentKind,
    pub display_name: String,
    #[serde(default)]
    pub color: Option<String>,
    #[serde(default = "yes")]
    pub enabled: bool,
    #[serde(default)]
    pub binary_path: Option<String>,
    #[serde(default)]
    pub config_dir: Option<String>,
    #[serde(default)]
    pub launch_args: Vec<String>,
    #[serde(default = "yes")]
    pub usage_access: bool,
}

#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct EnvVarInput {
    pub name: String,
    // For a secret, null keeps the value already in the keychain.
    pub value: Option<String>,
    #[serde(default)]
    pub secret: bool,
}

#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum InstanceState {
    Authenticated,
    NotSignedIn,
    NotInstalled,
    Disabled,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct InstanceStatus {
    pub id: String,
    pub state: InstanceState,
    pub binary: Option<String>,
    pub version: Option<String>,
    pub signed_in: bool,
    pub email: Option<String>,
    pub plan: Option<String>,
    pub sign_in_command: Option<String>,
    pub install_hint: String,
    // Unix milliseconds.
    pub checked_at: i64,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct KindInfo {
    pub kind: AgentKind,
    pub label: String,
    pub program: String,
    pub install_hint: String,
    pub config_env: String,
    pub default_config_dir: Option<String>,
    pub capabilities: Capabilities,
}

#[derive(Default)]
struct Inner {
    path: OnceLock<PathBuf>,
    instances: Mutex<Vec<Instance>>,
}

#[derive(Default, Clone)]
pub struct Providers(Arc<Inner>);

fn lock_error<T>(error: std::sync::PoisonError<T>) -> AppError {
    AppError::msg(error.to_string())
}

impl Providers {
    // Loads `providers.json`, creating it on first run from the accounts in `state.json`. Safe to call again.
    pub fn init(&self, data_dir: &Path) -> AppResult<()> {
        std::fs::create_dir_all(data_dir)?;
        let path = data_dir.join(FILE);
        let stored = match std::fs::read(&path) {
            Ok(bytes) => Some(serde_json::from_slice::<Value>(&bytes)?),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => None,
            Err(error) => return Err(error.into()),
        };
        let legacy = if stored.is_none() {
            std::fs::read(data_dir.join("state.json"))
                .ok()
                .and_then(|bytes| serde_json::from_slice::<Value>(&bytes).ok())
        } else {
            None
        };
        let (instances, changed) = migrate(stored.as_ref(), legacy.as_ref());
        let _ = self.0.path.set(path);
        *self.0.instances.lock().map_err(lock_error)? = instances;
        if changed {
            self.save()?;
        }
        Ok(())
    }

    fn save(&self) -> AppResult<()> {
        let Some(path) = self.0.path.get() else {
            return Ok(());
        };
        let instances = self.0.instances.lock().map_err(lock_error)?.clone();
        let bytes =
            serde_json::to_vec_pretty(&json!({ "version": VERSION, "instances": instances }))?;
        crate::fs::write_atomic(path, &bytes)
    }

    pub fn list(&self) -> AppResult<Vec<Instance>> {
        Ok(self.0.instances.lock().map_err(lock_error)?.clone())
    }

    fn get(&self, id: &str) -> AppResult<Instance> {
        self.list()?
            .into_iter()
            .find(|instance| instance.id == id)
            .ok_or_else(|| AppError::msg("That provider instance no longer exists"))
    }

    pub fn find(&self, reference: &InstanceRef) -> Option<Instance> {
        let instances = self.0.instances.lock().ok()?;
        find(&instances, reference).cloned()
    }

    // Everything needed to start the instance's CLI. Secret variables are read from the keychain here.
    pub fn runtime(&self, reference: &InstanceRef) -> AppResult<Runtime> {
        let Some(instance) = self.find(reference) else {
            return Ok(Runtime::bare(reference));
        };
        let env = instance
            .env
            .iter()
            .filter_map(|var| {
                let value = if var.secret {
                    secrets::read(&instance.id, &var.name).ok().flatten()
                } else {
                    var.value.clone()
                };
                value.map(|value| (var.name.clone(), value))
            })
            .collect();
        Ok(runtime_of(&instance, env))
    }

    fn update(
        &self,
        id: &str,
        change: impl FnOnce(&mut Instance) -> AppResult<()>,
    ) -> AppResult<Instance> {
        let updated = {
            let mut instances = self.0.instances.lock().map_err(lock_error)?;
            let instance = instances
                .iter_mut()
                .find(|instance| instance.id == id)
                .ok_or_else(|| AppError::msg("That provider instance no longer exists"))?;
            change(instance)?;
            instance.clone()
        };
        self.save()?;
        Ok(updated)
    }

    pub fn create(&self, draft: InstanceDraft) -> AppResult<Instance> {
        let mut instance = Instance {
            id: format!("{}:{}", draft.kind.id(), uuid::Uuid::new_v4()),
            ..Instance::default_for(draft.kind)
        };
        apply_draft(&mut instance, draft)?;
        self.0
            .instances
            .lock()
            .map_err(lock_error)?
            .push(instance.clone());
        self.save()?;
        Ok(instance)
    }

    pub fn edit(&self, id: &str, draft: InstanceDraft) -> AppResult<Instance> {
        self.update(id, |instance| {
            if draft.kind != instance.kind {
                return Err(AppError::msg("An instance cannot change its provider"));
            }
            apply_draft(instance, draft)
        })
    }

    pub fn delete(&self, id: &str) -> AppResult<()> {
        let removed = {
            let mut instances = self.0.instances.lock().map_err(lock_error)?;
            let index = instances
                .iter()
                .position(|instance| instance.id == id)
                .ok_or_else(|| AppError::msg("That provider instance no longer exists"))?;
            let kind = instances[index].kind;
            if instances
                .iter()
                .filter(|instance| instance.kind == kind)
                .count()
                == 1
            {
                return Err(AppError::msg(format!(
                    "{} needs at least one instance",
                    provider(kind).label()
                )));
            }
            instances.remove(index)
        };
        for var in removed.env.iter().filter(|var| var.secret) {
            let _ = secrets::delete(&removed.id, &var.name);
        }
        self.save()
    }

    pub fn set_env(&self, id: &str, vars: Vec<EnvVarInput>) -> AppResult<Instance> {
        let current = self.get(id)?;
        let next = next_env(&current.env, &vars)?;
        for input in vars.iter().filter(|input| input.secret) {
            if let Some(value) = &input.value {
                secrets::write(id, &input.name, value)?;
            }
        }
        for old in current.env.iter().filter(|old| old.secret) {
            if !next.iter().any(|var| var.secret && var.name == old.name) {
                let _ = secrets::delete(id, &old.name);
            }
        }
        self.update(id, |instance| {
            instance.env = next;
            Ok(())
        })
    }

    pub fn set_models(&self, id: &str, models: ModelPrefs) -> AppResult<Instance> {
        for custom in &models.custom {
            if custom.id.trim().is_empty() || custom.id.starts_with('-') {
                return Err(AppError::msg(format!(
                    "{} is not a valid model id",
                    custom.id
                )));
            }
        }
        self.update(id, |instance| {
            instance.models = models;
            Ok(())
        })
    }
}

fn runtime_of(instance: &Instance, env: Vec<(String, String)>) -> Runtime {
    Runtime {
        reference: instance.reference(),
        program: instance
            .binary_path
            .clone()
            .unwrap_or_else(|| provider(instance.kind).program().to_string()),
        launch_args: instance.launch_args.clone(),
        env,
    }
}

fn find<'a>(instances: &'a [Instance], reference: &InstanceRef) -> Option<&'a Instance> {
    let own = |instance: &&Instance| instance.kind == reference.provider;
    reference
        .instance_id
        .as_deref()
        .and_then(|id| {
            instances
                .iter()
                .filter(own)
                .find(|instance| instance.id == id)
        })
        .or_else(|| {
            instances
                .iter()
                .filter(own)
                .find(|instance| instance.config_dir == reference.config_dir)
        })
}

fn apply_draft(instance: &mut Instance, draft: InstanceDraft) -> AppResult<()> {
    let name = draft.display_name.trim();
    if name.is_empty() {
        return Err(AppError::msg("Give the instance a name"));
    }
    let binary_path = draft
        .binary_path
        .map(|path| path.trim().to_string())
        .filter(|path| !path.is_empty());
    if binary_path
        .as_deref()
        .is_some_and(|path| !Path::new(path).is_absolute())
    {
        return Err(AppError::msg("The binary path must be absolute"));
    }
    let config_dir = match draft.config_dir.as_deref().map(str::trim) {
        None | Some("") => None,
        Some(dir) => Some(crate::accounts::normalize_config_dir(dir)?),
    };
    if let Some(color) = &draft.color
        && !(color.starts_with('#')
            && color.len() <= 9
            && color[1..].chars().all(|c| c.is_ascii_hexdigit()))
    {
        return Err(AppError::msg("Colours are written as #rrggbb"));
    }
    instance.display_name = name.to_string();
    instance.color = draft.color;
    instance.enabled = draft.enabled;
    instance.binary_path = binary_path;
    instance.config_dir = config_dir;
    instance.launch_args = draft
        .launch_args
        .into_iter()
        .filter(|arg| !arg.is_empty())
        .collect();
    instance.usage_access = draft.usage_access;
    Ok(())
}

fn valid_env_name(name: &str) -> bool {
    let mut chars = name.chars();
    chars
        .next()
        .is_some_and(|first| first.is_ascii_alphabetic() || first == '_')
        && chars.all(|c| c.is_ascii_alphanumeric() || c == '_')
}

fn next_env(current: &[EnvVar], vars: &[EnvVarInput]) -> AppResult<Vec<EnvVar>> {
    let mut seen = std::collections::HashSet::new();
    vars.iter()
        .map(|input| {
            if !valid_env_name(&input.name) {
                return Err(AppError::msg(format!(
                    "{} is not a valid variable name",
                    input.name
                )));
            }
            if !seen.insert(input.name.clone()) {
                return Err(AppError::msg(format!("{} is set twice", input.name)));
            }
            let kept_secret = current
                .iter()
                .any(|old| old.secret && old.name == input.name);
            if input.secret && input.value.is_none() && !kept_secret {
                return Err(AppError::msg(format!("Enter a value for {}", input.name)));
            }
            Ok(EnvVar {
                name: input.name.clone(),
                value: if input.secret {
                    None
                } else {
                    Some(input.value.clone().unwrap_or_default())
                },
                secret: input.secret,
            })
        })
        .collect()
}

// Returns the instances and whether the file needs writing: on first run (seeded from the old accounts) or when a
// kind has no instance yet.
fn migrate(stored: Option<&Value>, legacy: Option<&Value>) -> (Vec<Instance>, bool) {
    let mut changed = stored.is_none();
    let mut instances: Vec<Instance> = stored
        .and_then(|stored| stored["instances"].as_array())
        .into_iter()
        .flatten()
        .filter_map(|entry| serde_json::from_value(entry.clone()).ok())
        .collect();
    if stored.is_none() {
        instances.extend(legacy_instances(legacy));
    }
    for kind in AgentKind::ALL {
        if !instances.iter().any(|instance| instance.kind == kind) {
            let position = instances
                .iter()
                .position(|instance| kind_rank(instance.kind) > kind_rank(kind))
                .unwrap_or(instances.len());
            instances.insert(position, Instance::default_for(kind));
            changed = true;
        }
    }
    (instances, changed)
}

fn kind_rank(kind: AgentKind) -> usize {
    AgentKind::ALL
        .iter()
        .position(|other| *other == kind)
        .unwrap_or_default()
}

// The accounts the app knew before instances (`accounts.accounts` in state.json) keep their ids, so sessions'
// saved model choices and favourites still point at them.
fn legacy_instances(legacy: Option<&Value>) -> Vec<Instance> {
    let accounts = legacy.map(|legacy| &legacy["accounts"]);
    let favorites: Vec<&str> = accounts
        .and_then(|accounts| accounts["favorites"].as_array())
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .collect();
    let mut instances: Vec<Instance> = AgentKind::ALL
        .into_iter()
        .map(Instance::default_for)
        .collect();
    for account in accounts
        .and_then(|accounts| accounts["accounts"].as_array())
        .into_iter()
        .flatten()
    {
        let (Some(kind), Some(dir)) = (
            serde_json::from_value::<AgentKind>(account["provider"].clone()).ok(),
            account["configDir"].as_str(),
        ) else {
            continue;
        };
        let id = account["id"]
            .as_str()
            .map(str::to_string)
            .unwrap_or_else(|| format!("{}:{dir}", kind.id()));
        if instances.iter().any(|instance| instance.id == id) {
            continue;
        }
        let instance = Instance {
            id,
            display_name: account["label"]
                .as_str()
                .unwrap_or(provider(kind).label())
                .to_string(),
            config_dir: Some(dir.to_string()),
            ..Instance::default_for(kind)
        };
        let position = instances
            .iter()
            .rposition(|other| other.kind == kind)
            .map_or(instances.len(), |index| index + 1);
        instances.insert(position, instance);
    }
    // A key is `<account id>:<model>`; the longest id that prefixes it owns it, since folder paths may hold `:`.
    for key in favorites {
        let owner = instances
            .iter()
            .enumerate()
            .filter(|(_, instance)| key.starts_with(&format!("{}:", instance.id)))
            .max_by_key(|(_, instance)| instance.id.len())
            .map(|(index, _)| index);
        if let Some(index) = owner {
            let instance = &mut instances[index];
            let model = key[instance.id.len() + 1..].to_string();
            if !model.is_empty() && !instance.models.favorites.contains(&model) {
                instance.models.favorites.push(model);
            }
        }
    }
    instances
}

fn now_millis() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|elapsed| elapsed.as_millis() as i64)
        .unwrap_or_default()
}

fn resolve_binary(program: &str) -> Option<PathBuf> {
    let path = Path::new(program);
    if path.is_absolute() {
        return path.is_file().then(|| path.to_path_buf());
    }
    std::env::var_os("PATH").and_then(|paths| {
        std::env::split_paths(&paths)
            .map(|dir| dir.join(program))
            .find(|candidate| candidate.is_file())
    })
}

pub fn parse_version(output: &str) -> Option<String> {
    output
        .split(|c: char| c.is_whitespace() || c == '(' || c == ')' || c == ',')
        .map(|token| token.trim_start_matches('v'))
        .find(|token| {
            let mut parts = token.split('.');
            let numeric = |part: Option<&str>| {
                part.is_some_and(|part| {
                    !part.is_empty() && part.chars().all(|c| c.is_ascii_digit())
                })
            };
            numeric(parts.next()) && numeric(parts.next())
        })
        .map(str::to_string)
}

async fn version(runtime: &Runtime, binary: &Path) -> Option<String> {
    let mut command = tokio::process::Command::new(binary);
    command.arg("--version").kill_on_drop(true);
    for (name, value) in &runtime.env {
        command.env(name, value);
    }
    let output = tokio::time::timeout(VERSION_TIMEOUT, command.output())
        .await
        .ok()?
        .ok()?;
    parse_version(&String::from_utf8_lossy(&output.stdout))
        .or_else(|| parse_version(&String::from_utf8_lossy(&output.stderr)))
}

async fn detect(instance: Instance) -> InstanceStatus {
    let kind = provider(instance.kind);
    let runtime = runtime_of(&instance, Vec::new());
    let binary = resolve_binary(&runtime.program);
    let version = match &binary {
        Some(binary) => version(&runtime, binary).await,
        None => None,
    };
    let env: Vec<(String, String)> = instance
        .env
        .iter()
        .map(|var| (var.name.clone(), var.value.clone().unwrap_or_default()))
        .collect();
    let config_dir = instance.config_dir.clone();
    let profile = {
        let env = env.clone();
        blocking(move || Ok(provider(instance.kind).profile(config_dir.as_deref(), &env)))
            .await
            .unwrap_or(crate::agents::provider::Profile {
                email: None,
                plan: None,
                signed_in: false,
            })
    };
    let state = if !instance.enabled {
        InstanceState::Disabled
    } else if binary.is_none() {
        InstanceState::NotInstalled
    } else if profile.signed_in {
        InstanceState::Authenticated
    } else {
        InstanceState::NotSignedIn
    };
    InstanceStatus {
        id: instance.id.clone(),
        state,
        binary: binary.map(|binary| binary.to_string_lossy().into_owned()),
        version,
        signed_in: profile.signed_in,
        email: profile.email,
        plan: profile.plan,
        sign_in_command: (!profile.signed_in)
            .then(|| kind.sign_in_command(instance.config_dir.as_deref())),
        install_hint: kind.install_hint().to_string(),
        checked_at: now_millis(),
    }
}

pub(crate) mod secrets {
    use crate::error::AppResult;

    const SERVICE: &str = "Mood Code provider environment";

    fn account(instance_id: &str, name: &str) -> String {
        format!("{instance_id}/{name}")
    }

    #[cfg(target_os = "macos")]
    pub fn write(instance_id: &str, name: &str, value: &str) -> AppResult<()> {
        security_framework::passwords::set_generic_password(
            SERVICE,
            &account(instance_id, name),
            value.as_bytes(),
        )
        .map_err(|error| {
            crate::error::AppError::msg(format!("Could not save {name} in the keychain: {error}"))
        })
    }

    #[cfg(target_os = "macos")]
    pub fn read(instance_id: &str, name: &str) -> AppResult<Option<String>> {
        match security_framework::passwords::get_generic_password(
            SERVICE,
            &account(instance_id, name),
        ) {
            Ok(bytes) => Ok(Some(String::from_utf8_lossy(&bytes).into_owned())),
            Err(_) => Ok(None),
        }
    }

    #[cfg(target_os = "macos")]
    pub fn delete(instance_id: &str, name: &str) -> AppResult<()> {
        let _ = security_framework::passwords::delete_generic_password(
            SERVICE,
            &account(instance_id, name),
        );
        Ok(())
    }

    #[cfg(not(target_os = "macos"))]
    pub fn write(_instance_id: &str, name: &str, _value: &str) -> AppResult<()> {
        Err(crate::error::AppError::msg(format!(
            "Secret variables need the macOS keychain; {name} was not saved"
        )))
    }

    #[cfg(not(target_os = "macos"))]
    pub fn read(_instance_id: &str, _name: &str) -> AppResult<Option<String>> {
        Ok(None)
    }

    #[cfg(not(target_os = "macos"))]
    pub fn delete(_instance_id: &str, _name: &str) -> AppResult<()> {
        Ok(())
    }
}

#[tauri::command]
pub async fn providers_list(providers: State<'_, Providers>) -> AppResult<Vec<Instance>> {
    providers.list()
}

#[tauri::command]
pub async fn providers_kinds() -> AppResult<Vec<KindInfo>> {
    let home = crate::accounts::home();
    Ok(AgentKind::ALL
        .into_iter()
        .map(provider)
        .map(|info| KindInfo {
            kind: info.kind(),
            label: info.label().to_string(),
            program: info.program().to_string(),
            install_hint: info.install_hint().to_string(),
            config_env: info
                .config_env("")
                .first()
                .map(|(name, _)| name.to_string())
                .unwrap_or_default(),
            default_config_dir: home
                .as_deref()
                .map(|home| info.default_config_dir(home).to_string_lossy().into_owned()),
            capabilities: info.capabilities(),
        })
        .collect())
}

#[tauri::command]
pub async fn providers_detect(
    providers: State<'_, Providers>,
    ids: Option<Vec<String>>,
) -> AppResult<Vec<InstanceStatus>> {
    let instances: Vec<Instance> = providers
        .list()?
        .into_iter()
        .filter(|instance| ids.as_ref().is_none_or(|ids| ids.contains(&instance.id)))
        .collect();
    let tasks: Vec<_> = instances
        .into_iter()
        .map(|instance| tokio::spawn(detect(instance)))
        .collect();
    let mut statuses = Vec::with_capacity(tasks.len());
    for task in tasks {
        statuses.push(
            task.await
                .map_err(|error| AppError::msg(error.to_string()))?,
        );
    }
    Ok(statuses)
}

#[tauri::command]
pub async fn provider_create(
    providers: State<'_, Providers>,
    draft: InstanceDraft,
) -> AppResult<Instance> {
    let providers = providers.inner().clone();
    blocking(move || providers.create(draft)).await
}

#[tauri::command]
pub async fn provider_update(
    providers: State<'_, Providers>,
    id: String,
    draft: InstanceDraft,
) -> AppResult<Instance> {
    let providers = providers.inner().clone();
    blocking(move || providers.edit(&id, draft)).await
}

#[tauri::command]
pub async fn provider_delete(providers: State<'_, Providers>, id: String) -> AppResult<()> {
    let providers = providers.inner().clone();
    blocking(move || providers.delete(&id)).await
}

#[tauri::command]
pub async fn provider_set_env(
    providers: State<'_, Providers>,
    id: String,
    vars: Vec<EnvVarInput>,
) -> AppResult<Instance> {
    let providers = providers.inner().clone();
    blocking(move || providers.set_env(&id, vars)).await
}

#[tauri::command]
pub async fn provider_set_models(
    providers: State<'_, Providers>,
    id: String,
    models: ModelPrefs,
) -> AppResult<Instance> {
    let providers = providers.inner().clone();
    blocking(move || providers.set_models(&id, models)).await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn legacy_state() -> Value {
        json!({ "version": 4, "accounts": {
            "accounts": [
                { "id": "claude:default", "provider": "claude", "configDir": null, "label": "me@example.com" },
                { "id": "claude:/Users/me/.claude-work", "provider": "claude", "configDir": "/Users/me/.claude-work", "label": "work@example.com" },
                { "id": "codex:default", "provider": "codex", "configDir": null, "label": "Codex" }
            ],
            "favorites": ["claude:default:opus", "claude:/Users/me/.claude-work:sonnet", "codex:default:gpt-6-luna"],
            "lastChoice": null
        } })
    }

    #[test]
    fn first_run_seeds_every_kind_and_keeps_old_account_ids() {
        let (instances, changed) = migrate(None, Some(&legacy_state()));
        assert!(changed);
        let ids: Vec<&str> = instances
            .iter()
            .map(|instance| instance.id.as_str())
            .collect();
        assert_eq!(
            ids,
            [
                "claude:default",
                "claude:/Users/me/.claude-work",
                "codex:default",
                "opencode:default",
                "gemini:default",
                "muse:default"
            ]
        );
        assert_eq!(instances[1].display_name, "work@example.com");
        assert_eq!(
            instances[1].config_dir.as_deref(),
            Some("/Users/me/.claude-work")
        );
        assert_eq!(instances[0].models.favorites, ["opus"]);
        assert_eq!(instances[1].models.favorites, ["sonnet"]);
        assert_eq!(instances[2].models.favorites, ["gpt-6-luna"]);

        let stored = json!({ "version": 1, "instances": instances });
        let (again, changed) = migrate(Some(&stored), Some(&legacy_state()));
        assert!(!changed);
        assert_eq!(again, instances);
    }

    #[test]
    fn a_missing_kind_is_added_to_an_existing_file() {
        let stored = json!({ "version": 1, "instances": [
            { "id": "claude:default", "kind": "claude", "displayName": "Claude" },
            { "id": "codex:default", "kind": "codex", "displayName": "Codex", "enabled": false }
        ] });
        let (instances, changed) = migrate(Some(&stored), None);
        assert!(changed);
        assert_eq!(instances.len(), 5);
        assert!(!instances[1].enabled);
        assert!(instances[0].usage_access);
        assert_eq!(instances[2].kind, AgentKind::OpenCode);
    }

    #[test]
    fn refs_saved_before_instances_resolve_by_folder() {
        let (instances, _) = migrate(None, Some(&legacy_state()));
        let old = InstanceRef::new(AgentKind::Claude, Some("/Users/me/.claude-work".into()));
        assert_eq!(
            find(&instances, &old).map(|instance| instance.id.as_str()),
            Some("claude:/Users/me/.claude-work")
        );
        let by_id = InstanceRef {
            instance_id: Some("claude:default".into()),
            ..old.clone()
        };
        assert_eq!(find(&instances, &by_id).unwrap().config_dir, None);
        let wrong_kind = InstanceRef {
            provider: AgentKind::Codex,
            ..by_id
        };
        assert!(find(&instances, &wrong_kind).is_none());
        let runtime = runtime_of(&instances[1], Vec::new());
        assert_eq!(runtime.program, "claude");
        assert_eq!(
            runtime.reference.instance_id.as_deref(),
            Some("claude:/Users/me/.claude-work")
        );
    }

    #[test]
    fn instances_are_created_edited_and_kept_per_kind() {
        let dir = tempfile::tempdir().unwrap();
        let providers = Providers::default();
        providers.init(dir.path()).unwrap();
        assert_eq!(providers.list().unwrap().len(), 5);
        let created = providers
            .create(InstanceDraft {
                kind: AgentKind::OpenCode,
                display_name: " Work OpenCode ".into(),
                color: Some("#ff8800".into()),
                enabled: true,
                binary_path: Some("/opt/homebrew/bin/opencode".into()),
                config_dir: Some("/tmp/oc-work/".into()),
                launch_args: vec!["--log-level".into(), "".into(), "WARN".into()],
                usage_access: false,
            })
            .unwrap();
        assert!(created.id.starts_with("opencode:"));
        assert_eq!(created.display_name, "Work OpenCode");
        assert_eq!(created.config_dir.as_deref(), Some("/tmp/oc-work"));
        assert_eq!(created.launch_args, ["--log-level", "WARN"]);

        let reloaded = Providers::default();
        reloaded.init(dir.path()).unwrap();
        assert_eq!(reloaded.list().unwrap(), providers.list().unwrap());

        let with_env = providers
            .set_env(
                &created.id,
                vec![EnvVarInput {
                    name: "OPENCODE_DISABLE_AUTOUPDATE".into(),
                    value: Some("1".into()),
                    secret: false,
                }],
            )
            .unwrap();
        assert_eq!(with_env.env[0].value.as_deref(), Some("1"));
        let runtime = providers.runtime(&created.reference()).unwrap();
        assert_eq!(
            runtime.env,
            [("OPENCODE_DISABLE_AUTOUPDATE".to_string(), "1".to_string())]
        );
        assert_eq!(runtime.launch_args, ["--log-level", "WARN"]);

        let bad = |name: &str| {
            providers.set_env(
                &created.id,
                vec![EnvVarInput {
                    name: name.into(),
                    value: Some("x".into()),
                    secret: false,
                }],
            )
        };
        assert!(bad("1ABC").is_err());
        assert!(bad("A=B").is_err());
        assert!(
            providers
                .set_env(
                    &created.id,
                    vec![EnvVarInput {
                        name: "API_KEY".into(),
                        value: None,
                        secret: true
                    }]
                )
                .is_err()
        );

        let models = ModelPrefs {
            favorites: vec!["opencode/big-pickle".into()],
            hidden: vec!["opencode/old".into()],
            custom: vec![CustomModel {
                id: "ollama/qwen".into(),
                display_name: "Qwen".into(),
            }],
            ..ModelPrefs::default()
        };
        assert_eq!(
            providers
                .set_models(&created.id, models.clone())
                .unwrap()
                .models,
            models
        );

        assert!(providers.delete("opencode:default").is_ok());
        assert!(providers.delete(&created.id).is_err());
        assert!(
            providers
                .edit(
                    "claude:default",
                    InstanceDraft {
                        kind: AgentKind::Codex,
                        display_name: "x".into(),
                        color: None,
                        enabled: true,
                        binary_path: None,
                        config_dir: None,
                        launch_args: Vec::new(),
                        usage_access: true,
                    }
                )
                .is_err()
        );
    }

    #[test]
    fn versions_come_from_each_clis_own_format() {
        assert_eq!(
            parse_version("2.1.337 (Claude Code)").as_deref(),
            Some("2.1.337")
        );
        assert_eq!(
            parse_version("codex-cli 0.172.0").as_deref(),
            Some("0.172.0")
        );
        assert_eq!(parse_version("1.19.6\n").as_deref(), Some("1.19.6"));
        assert_eq!(
            parse_version("Muse Code 1.4.25 (1.4.25-R9361.1)").as_deref(),
            Some("1.4.25")
        );
        assert_eq!(parse_version("v0.21.0").as_deref(), Some("0.21.0"));
        assert_eq!(parse_version("no version"), None);
    }
}
