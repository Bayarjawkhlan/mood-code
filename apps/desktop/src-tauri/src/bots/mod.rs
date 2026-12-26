mod access;
mod contents;
mod context;
mod face;
mod fetch;
pub mod github;
pub mod look;
pub mod package;
pub mod services;
pub mod starter;
mod store;
mod text;
pub mod tool_args;
mod triggers;
pub mod work;

use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State};

use crate::agents::SessionHost;
use crate::automation::events::Automations;
use crate::automation::github::GithubPoller;
use crate::error::{AppError, AppResult, blocking};
use crate::memory::{self, Memory};
use access::AccessDraft;
use contents::{BotContents, NamedText};
pub use context::{BotRequest, BotRole, SessionBot, block_hash};
pub use github::{BotSource, GithubChannels};
pub use look::may_run;
use package::BotPackage;
pub use services::BotServices;
use starter::StarterTrigger;
pub use store::{BOTS_FOLDER, SKILLS_DIR};
use store::{Bot, BotFile, BotSettings, BotStore, NewTrigger, SOUL};
use triggers::{Proposal, Trigger, TriggerDraft};

const CHANGED_EVENT: &str = "bots-changed";

// Every change reads and rewrites `bots.json`, so changes take turns.
#[derive(Default)]
pub struct Bots(Arc<Mutex<()>>);

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BotEntry {
    #[serde(flatten)]
    bot: Bot,
    folder: String,
    folder_gone: bool,
    purpose: Option<String>,
}

fn open_store(app: &AppHandle, memory: &Memory) -> AppResult<BotStore> {
    Ok(BotStore::new(
        crate::app::store::data_dir(app)?.join("bots.json"),
        memory::vault_dir(app, memory)?,
        app.path().home_dir()?,
        crate::app::store::user_dir(app)?.join(store::BOTS_FOLDER),
    ))
}

fn entry(store: &BotStore, bot: Bot) -> BotEntry {
    let folder = store.folder(&bot);
    let purpose = crate::system::guarded::read_to_string(folder.join(SOUL))
        .ok()
        .and_then(|text| store::purpose(&text));
    BotEntry {
        bot,
        folder_gone: !folder.is_dir(),
        folder: folder.to_string_lossy().into_owned(),
        purpose,
    }
}

async fn change<T: Send + 'static>(
    app: &AppHandle,
    memory: &Memory,
    bots: &Bots,
    task: impl FnOnce(&BotStore) -> AppResult<T> + Send + 'static,
) -> AppResult<T> {
    let store = open_store(app, memory)?;
    let lock = bots.0.clone();
    let result = blocking(move || {
        let _turn = lock
            .lock()
            .map_err(|error| AppError::msg(error.to_string()))?;
        task(&store)
    })
    .await?;
    let _ = app.emit(CHANGED_EVENT, ());
    Ok(result)
}

// Under this name a bot's "Always allow" rules live beside the automations' ones.
pub fn rule_owner(bot_id: &str) -> String {
    format!("bot:{bot_id}")
}

pub fn is_rule_owner(owner: &str) -> bool {
    owner.starts_with("bot:")
}

fn look_soon(app: &AppHandle) {
    app.state::<GithubPoller>().poll_soon();
    app.state::<BotServices>().look_soon();
}

fn now_ms() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

pub async fn session_bot(
    app: &AppHandle,
    memory: &Memory,
    request: Option<&BotRequest>,
) -> AppResult<Option<SessionBot>> {
    let Some(request) = request.cloned() else {
        return Ok(None);
    };
    let store = open_store(app, memory)?;
    blocking(move || {
        let Ok(bot) = store.get(&request.bot_id) else {
            return Ok(None);
        };
        Ok(Some(SessionBot {
            folder: store.folder(&bot),
            repos: github::known_repos(&bot),
            projects: bot.projects,
            name: bot.name,
            handle: bot.handle,
            home_folder: bot.home_folder,
            open_reads: bot.open_reads,
            commits_work: bot.commits_work,
            starters: bot.starter_triggers,
            role: request.role,
        }))
    })
    .await
}

#[tauri::command]
pub async fn bots_list(app: AppHandle, memory: State<'_, Memory>) -> AppResult<Vec<BotEntry>> {
    let store = open_store(&app, &memory)?;
    blocking(move || {
        let bots = store.list()?;
        Ok(bots.into_iter().map(|bot| entry(&store, bot)).collect())
    })
    .await
}

#[tauri::command]
pub async fn bots_create(
    app: AppHandle,
    memory: State<'_, Memory>,
    bots: State<'_, Bots>,
    settings: BotSettings,
    contents: BotContents,
) -> AppResult<BotEntry> {
    let id = uuid::Uuid::new_v4().to_string();
    change(&app, &memory, &bots, move |store| {
        let bot = store.create(settings, contents, id, now_ms())?;
        Ok(entry(store, bot))
    })
    .await
}

#[tauri::command]
pub async fn bots_update(
    app: AppHandle,
    memory: State<'_, Memory>,
    bots: State<'_, Bots>,
    id: String,
    settings: BotSettings,
) -> AppResult<BotEntry> {
    let owner = rule_owner(&id);
    let (saved, keeps_rules) = change(&app, &memory, &bots, move |store| {
        let before = store.get(&id)?;
        let bot = store.update(&id, settings)?;
        let keeps_rules = bot.works_like(&before);
        Ok((entry(store, bot), keeps_rules))
    })
    .await?;
    if !keeps_rules {
        app.state::<Automations>()
            .change_rules(&app, &owner, |file| {
                file.rules.remove(&owner);
            })?;
        app.state::<SessionHost>().set_standing(&owner, &[])?;
    }
    Ok(saved)
}

#[tauri::command]
pub async fn bots_set_paused(
    app: AppHandle,
    memory: State<'_, Memory>,
    bots: State<'_, Bots>,
    id: String,
    paused: bool,
) -> AppResult<()> {
    change(&app, &memory, &bots, move |store| {
        store.set_paused(&id, paused, now_ms()).map(|_| ())
    })
    .await?;
    look_soon(&app);
    Ok(())
}

#[tauri::command]
pub async fn bots_access_save(
    app: AppHandle,
    memory: State<'_, Memory>,
    bots: State<'_, Bots>,
    id: String,
    draft: AccessDraft,
) -> AppResult<BotEntry> {
    let saved = change(&app, &memory, &bots, move |store| {
        let bot = store.save_access(&id, draft)?;
        Ok(entry(store, bot))
    })
    .await?;
    look_soon(&app);
    Ok(saved)
}

fn to_trash(folder: &Path) -> AppResult<()> {
    crate::workspace::fs::trash_context()
        .delete(folder)
        .map_err(|error| AppError::msg(format!("Could not move to the Trash: {error}")))
}

// The soul and memory go to the Trash; the home folder is the user's and stays.
#[tauri::command]
pub async fn bots_delete(
    app: AppHandle,
    memory: State<'_, Memory>,
    bots: State<'_, Bots>,
    id: String,
) -> AppResult<()> {
    let owner = rule_owner(&id);
    change(&app, &memory, &bots, move |store| {
        store.delete(&id, to_trash).map(|_| ())
    })
    .await?;
    app.state::<Automations>().forget(&app, &owner)
}

#[tauri::command]
pub async fn bots_files(
    app: AppHandle,
    memory: State<'_, Memory>,
    id: String,
) -> AppResult<Option<Vec<BotFile>>> {
    let store = open_store(&app, &memory)?;
    blocking(move || store.files(&id)).await
}

#[tauri::command]
pub async fn bots_folder_restore(
    app: AppHandle,
    memory: State<'_, Memory>,
    bots: State<'_, Bots>,
    id: String,
    from: Option<PathBuf>,
) -> AppResult<()> {
    change(&app, &memory, &bots, move |store| {
        store.restore_folder(&id, from.as_deref()).map(|_| ())
    })
    .await
}

#[tauri::command]
pub async fn bots_read_file(
    app: AppHandle,
    memory: State<'_, Memory>,
    id: String,
    name: String,
) -> AppResult<String> {
    let store = open_store(&app, &memory)?;
    blocking(move || store.read_file(&id, &name)).await
}

#[tauri::command]
pub async fn bots_write_file(
    app: AppHandle,
    memory: State<'_, Memory>,
    bots: State<'_, Bots>,
    id: String,
    name: String,
    text: String,
    base: Option<String>,
) -> AppResult<()> {
    change(&app, &memory, &bots, move |store| {
        store.write_file(&id, &name, &text, base.as_deref(), now_ms())
    })
    .await
}

#[tauri::command]
pub async fn bots_skill_add(
    app: AppHandle,
    memory: State<'_, Memory>,
    bots: State<'_, Bots>,
    id: String,
    skill: NamedText,
) -> AppResult<()> {
    change(&app, &memory, &bots, move |store| {
        store.add_skill(&id, &skill)
    })
    .await
}

#[tauri::command]
pub async fn bots_skill_remove(
    app: AppHandle,
    memory: State<'_, Memory>,
    bots: State<'_, Bots>,
    id: String,
    name: String,
) -> AppResult<()> {
    change(&app, &memory, &bots, move |store| {
        store.remove_skill(&id, &name, to_trash)
    })
    .await
}

#[tauri::command]
pub async fn bots_package(
    app: AppHandle,
    memory: State<'_, Memory>,
    id: String,
) -> AppResult<BotPackage> {
    let store = open_store(&app, &memory)?;
    blocking(move || {
        let (bot, contents) = store.contents(&id)?;
        Ok(BotPackage::new(bot.name, bot.face, contents))
    })
    .await
}

// The web view sends back what the owner saw and picked, so nothing is added between the review and the file.
#[tauri::command]
pub async fn bots_package_write(package: BotPackage, path: String) -> AppResult<()> {
    blocking(move || {
        if !path.ends_with(".json") {
            return Err(AppError::msg("Save the bot as a .json file"));
        }
        let bytes = package::to_bytes(package)?;
        crate::workspace::fs::write_atomic(&PathBuf::from(path), &bytes)
    })
    .await
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FoundPackage {
    package: BotPackage,
    // The file's name, the host the text came from after redirects, or the plugin's name.
    source: String,
}

impl FoundPackage {
    pub fn parse(bytes: &[u8], source: String) -> AppResult<Self> {
        Ok(Self {
            package: package::parse(bytes)?,
            source,
        })
    }
}

#[tauri::command]
pub async fn bots_package_read(path: String) -> AppResult<FoundPackage> {
    blocking(move || {
        let path = PathBuf::from(path);
        let file = crate::system::guarded::open(&path)?;
        let mut bytes = Vec::new();
        file.take(package::MAX_BYTES as u64 + 1)
            .read_to_end(&mut bytes)?;
        let name = path.file_name().unwrap_or_default().to_string_lossy();
        FoundPackage::parse(&bytes, name.into_owned())
    })
    .await
}

#[tauri::command]
pub async fn bots_package_fetch(link: String) -> AppResult<FoundPackage> {
    let (bytes, source) = fetch::fetch(&link).await?;
    FoundPackage::parse(&bytes, source)
}

#[tauri::command]
pub async fn bots_trigger_create(
    app: AppHandle,
    memory: State<'_, Memory>,
    bots: State<'_, Bots>,
    bot_id: String,
    draft: TriggerDraft,
    starter: Option<StarterTrigger>,
    proposal: Option<Proposal>,
) -> AppResult<Trigger> {
    let new = NewTrigger {
        id: uuid::Uuid::new_v4().to_string(),
        draft,
        starter,
        proposal,
    };
    let trigger = change(&app, &memory, &bots, move |store| {
        store.create_trigger(&bot_id, new, now_ms())
    })
    .await?;
    look_soon(&app);
    Ok(trigger)
}

#[tauri::command]
pub async fn bots_pull_request_repo(
    app: AppHandle,
    memory: State<'_, Memory>,
    bot_id: String,
    project_id: String,
) -> AppResult<String> {
    let store = open_store(&app, &memory)?;
    blocking(move || store::repository_of(&store.get(&bot_id)?, Some(&project_id))).await
}

#[tauri::command]
pub async fn bots_trigger_update(
    app: AppHandle,
    memory: State<'_, Memory>,
    bots: State<'_, Bots>,
    bot_id: String,
    trigger_id: String,
    draft: TriggerDraft,
) -> AppResult<Trigger> {
    let trigger = change(&app, &memory, &bots, move |store| {
        store.update_trigger(&bot_id, &trigger_id, draft, now_ms())
    })
    .await?;
    look_soon(&app);
    Ok(trigger)
}

#[tauri::command]
pub async fn bots_trigger_approve(
    app: AppHandle,
    memory: State<'_, Memory>,
    bots: State<'_, Bots>,
    bot_id: String,
    trigger_id: String,
    read: Option<Trigger>,
) -> AppResult<Trigger> {
    let trigger = change(&app, &memory, &bots, move |store| {
        store.approve_trigger(&bot_id, &trigger_id, read.as_ref(), now_ms())
    })
    .await?;
    look_soon(&app);
    Ok(trigger)
}

#[tauri::command]
pub async fn bots_starter_drop(
    app: AppHandle,
    memory: State<'_, Memory>,
    bots: State<'_, Bots>,
    bot_id: String,
    starter: StarterTrigger,
) -> AppResult<BotEntry> {
    change(&app, &memory, &bots, move |store| {
        let bot = store.drop_starter(&bot_id, &starter)?;
        Ok(entry(store, bot))
    })
    .await
}

#[tauri::command]
pub async fn bots_trigger_set_enabled(
    app: AppHandle,
    memory: State<'_, Memory>,
    bots: State<'_, Bots>,
    bot_id: String,
    trigger_id: String,
    enabled: bool,
) -> AppResult<Trigger> {
    let trigger = change(&app, &memory, &bots, move |store| {
        store.set_trigger_enabled(&bot_id, &trigger_id, enabled, now_ms())
    })
    .await?;
    look_soon(&app);
    Ok(trigger)
}

#[tauri::command]
pub async fn bots_trigger_delete(
    app: AppHandle,
    memory: State<'_, Memory>,
    bots: State<'_, Bots>,
    bot_id: String,
    trigger_id: String,
) -> AppResult<()> {
    change(&app, &memory, &bots, move |store| {
        store.delete_trigger(&bot_id, &trigger_id)
    })
    .await
}
