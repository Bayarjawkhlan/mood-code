mod access;
mod context;
pub mod github;
mod soul;
mod store;
mod triggers;

use std::sync::{Arc, Mutex};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State};

use crate::automation::github::GithubPoller;
use crate::error::{AppError, AppResult, blocking};
use crate::memory::{self, Memory};
use access::AccessDraft;
pub use context::{BotRequest, BotRole, SessionBot, block_hash};
pub use github::{BotSource, GithubChannels};
use soul::Template;
pub use store::BOTS_FOLDER;
use store::{Bot, BotFile, BotSettings, BotStore, SOUL};
use triggers::{Trigger, TriggerDraft};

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
    purpose: Option<String>,
}

fn open_store(app: &AppHandle, memory: &Memory) -> AppResult<BotStore> {
    Ok(BotStore::new(
        crate::app::store::data_dir(app)?.join("bots.json"),
        memory::vault_dir(app, memory)?,
        app.path().home_dir()?,
    ))
}

fn entry(store: &BotStore, bot: Bot) -> BotEntry {
    let folder = store.folder(&bot);
    let purpose = std::fs::read_to_string(folder.join(SOUL))
        .ok()
        .and_then(|text| store::purpose(&text));
    BotEntry {
        bot,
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
            projects: bot.projects.iter().map(|p| p.name.clone()).collect(),
            name: bot.name,
            handle: bot.handle,
            home_folder: bot.home_folder,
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
    template: Template,
) -> AppResult<BotEntry> {
    let id = uuid::Uuid::new_v4().to_string();
    change(&app, &memory, &bots, move |store| {
        let bot = store.create(settings, template, id, now_ms())?;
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
    change(&app, &memory, &bots, move |store| {
        let bot = store.update(&id, settings)?;
        Ok(entry(store, bot))
    })
    .await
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
    app.state::<GithubPoller>().poll_soon();
    Ok(())
}

#[tauri::command]
pub async fn bots_access_save(
    app: AppHandle,
    memory: State<'_, Memory>,
    bots: State<'_, Bots>,
    poller: State<'_, GithubPoller>,
    id: String,
    draft: AccessDraft,
) -> AppResult<BotEntry> {
    let saved = change(&app, &memory, &bots, move |store| {
        let bot = store.save_access(&id, draft)?;
        Ok(entry(store, bot))
    })
    .await?;
    poller.poll_soon();
    Ok(saved)
}

// The soul and memory go to the Trash; the home folder is the user's and stays.
#[tauri::command]
pub async fn bots_delete(
    app: AppHandle,
    memory: State<'_, Memory>,
    bots: State<'_, Bots>,
    id: String,
) -> AppResult<()> {
    change(&app, &memory, &bots, move |store| {
        store
            .delete(&id, |folder| {
                crate::workspace::fs::trash_context()
                    .delete(folder)
                    .map_err(|error| AppError::msg(format!("Could not move to the Trash: {error}")))
            })
            .map(|_| ())
    })
    .await
}

#[tauri::command]
pub async fn bots_files(
    app: AppHandle,
    memory: State<'_, Memory>,
    id: String,
) -> AppResult<Vec<BotFile>> {
    let store = open_store(&app, &memory)?;
    blocking(move || store.files(&id)).await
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
pub async fn bots_trigger_save(
    app: AppHandle,
    memory: State<'_, Memory>,
    bots: State<'_, Bots>,
    bot_id: String,
    trigger_id: Option<String>,
    draft: TriggerDraft,
) -> AppResult<Trigger> {
    let new_id = uuid::Uuid::new_v4().to_string();
    let trigger = change(&app, &memory, &bots, move |store| {
        store.save_trigger(&bot_id, trigger_id.as_deref(), draft, new_id, now_ms())
    })
    .await?;
    app.state::<GithubPoller>().poll_soon();
    Ok(trigger)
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
    app.state::<GithubPoller>().poll_soon();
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
