mod api;
mod cursor;
mod events;
mod prompt;

use std::collections::{BTreeMap, HashMap};
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::Duration;

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::sync::Notify;

use super::access::Admission;
use super::store::Bot;
use super::triggers::GithubEvent;
use crate::error::{AppError, AppResult, blocking};
use crate::memory::Memory;
use api::Verdict;
pub use cursor::{Activity, ChannelRequest};
use cursor::{ActivityKind, AskerRole, ChannelFile, RequestState};
use events::{Happening, Route};

const POLL_MS: i64 = 60_000;
// Monotonic sleeps stop while the Mac sleeps, so the loop re-reads the wall clock at least this often.
const GUARD_TICK_MS: i64 = 30_000;
const OWNER_TTL_MS: i64 = 30 * 60_000;
const REQUESTS_EVENT: &str = "bot-requests";
const STATUS_EVENT: &str = "bots-github-changed";

#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum ChannelState {
    Off,
    Paused,
    Listening,
    SignedOut,
    RateLimited,
    Error,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ChannelStatus {
    state: ChannelState,
    // The `gh` account replies post as.
    login: Option<String>,
    checked_at: Option<i64>,
    resumes_at: Option<i64>,
    message: Option<String>,
}

impl ChannelStatus {
    fn of(state: ChannelState) -> Self {
        Self {
            state,
            login: None,
            checked_at: None,
            resumes_at: None,
            message: None,
        }
    }
}

#[derive(Default)]
struct Inner {
    file: Option<ChannelFile>,
    path: Option<PathBuf>,
    statuses: HashMap<String, ChannelStatus>,
    owner: Option<(String, i64)>,
    // Unix ms; GitHub's limits are per account, so a limit pauses every bot.
    paused_until: Option<i64>,
    limited_in_a_row: u32,
    failed_in_a_row: u32,
}

#[derive(Default)]
pub struct GithubChannels {
    inner: Mutex<Inner>,
    wake: Notify,
}

impl GithubChannels {
    fn with<T>(
        &self,
        app: &AppHandle,
        task: impl FnOnce(&mut Inner, &mut ChannelFile) -> T,
    ) -> AppResult<T> {
        let mut inner = self
            .inner
            .lock()
            .map_err(|_| AppError::msg("The GitHub channel is unavailable"))?;
        if inner.file.is_none() {
            let path = cursor::file_path(&crate::app::store::data_dir(app)?);
            inner.file = Some(ChannelFile::load(&path));
            inner.path = Some(path);
        }
        let mut file = inner.file.take().unwrap_or_default();
        let result = task(&mut inner, &mut file);
        inner.file = Some(file);
        Ok(result)
    }

    fn save(&self, app: &AppHandle) -> AppResult<()> {
        self.with(app, |inner, file| match inner.path.clone() {
            Some(path) => file.save(&path),
            None => Ok(()),
        })?
    }

    pub fn poll_soon(&self) {
        self.wake.notify_one();
    }
}

fn now_ms() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

pub fn start(app: &AppHandle) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move { run_loop(app).await });
}

async fn run_loop(app: AppHandle) {
    let channels = app.state::<GithubChannels>();
    let mut next_at = 0;
    loop {
        if now_ms() >= next_at {
            let wait = tick(&app, &channels).await.unwrap_or_else(|error| {
                eprintln!("The GitHub channel could not poll: {error}");
                POLL_MS
            });
            next_at = now_ms() + wait;
        }
        let left = (next_at - now_ms()).clamp(1_000, GUARD_TICK_MS);
        tokio::select! {
            () = tokio::time::sleep(Duration::from_millis(left.unsigned_abs())) => {}
            () = channels.wake.notified() => next_at = 0,
        }
    }
}

async fn load_bots(app: &AppHandle) -> AppResult<Vec<Bot>> {
    let store = super::open_store(app, &app.state::<Memory>())?;
    blocking(move || store.list()).await
}

fn idle_status(bot: &Bot) -> ChannelStatus {
    ChannelStatus::of(if bot.paused {
        ChannelState::Paused
    } else {
        ChannelState::Off
    })
}

async fn owner_login(app: &AppHandle, channels: &GithubChannels, now: i64) -> AppResult<String> {
    let cached = channels.with(app, |inner, _| {
        inner
            .owner
            .clone()
            .filter(|(_, at)| now - at < OWNER_TTL_MS)
            .map(|(login, _)| login)
    })?;
    if let Some(login) = cached {
        return Ok(login);
    }
    let login = api::signed_in_login().await?;
    channels.with(app, |inner, _| inner.owner = Some((login.clone(), now)))?;
    Ok(login)
}

fn set_statuses(inner: &mut Inner, bots: &[Bot], active: &[&Bot], status: &ChannelStatus) {
    for bot in bots {
        let next = if active.iter().any(|candidate| candidate.id == bot.id) {
            status.clone()
        } else {
            idle_status(bot)
        };
        inner.statuses.insert(bot.id.clone(), next);
    }
    inner
        .statuses
        .retain(|id, _| bots.iter().any(|bot| &bot.id == id));
}

// One pass over every active bot's repositories. Returns how long to wait before the next pass.
async fn tick(app: &AppHandle, channels: &GithubChannels) -> AppResult<i64> {
    let bots = load_bots(app).await?;
    let now = now_ms();
    let watched: BTreeMap<String, Vec<String>> = bots
        .iter()
        .map(|bot| (bot.id.clone(), events::watched_repos(bot)))
        .collect();
    let active: Vec<&Bot> = bots
        .iter()
        .filter(|bot| !watched[&bot.id].is_empty())
        .collect();
    let paused_until = channels.with(app, |inner, file| {
        file.keep(&watched);
        inner.paused_until.filter(|until| *until > now)
    })?;
    let early = if active.is_empty() {
        Some((ChannelStatus::of(ChannelState::Off), POLL_MS))
    } else if let Some(until) = paused_until {
        let mut status = ChannelStatus::of(ChannelState::RateLimited);
        status.resumes_at = Some(until);
        Some((status, until - now))
    } else {
        None
    };
    if let Some((status, wait)) = early {
        channels.with(app, |inner, _| set_statuses(inner, &bots, &active, &status))?;
        channels.save(app)?;
        let _ = app.emit(STATUS_EVENT, ());
        return Ok(wait);
    }
    let owner = match owner_login(app, channels, now).await {
        Ok(login) => login,
        Err(error) => {
            let mut status = ChannelStatus::of(ChannelState::SignedOut);
            status.message = Some(error.to_string());
            channels.with(app, |inner, _| set_statuses(inner, &bots, &active, &status))?;
            let _ = app.emit(STATUS_EVENT, ());
            return Ok(POLL_MS);
        }
    };
    let mut outcome = Outcome::default();
    'bots: for bot in &active {
        for repo in &watched[&bot.id] {
            match poll_repo(app, channels, bot, repo, &owner, &mut outcome).await? {
                Step::Next => {}
                Step::Stop => break 'bots,
            }
        }
    }
    let wait = channels.with(app, |inner, file| {
        for channels in file.bots.values_mut() {
            for cursor in channels.repos.values_mut() {
                cursor.prune(now);
            }
        }
        let mut status = ChannelStatus::of(if outcome.limited_until.is_some() {
            ChannelState::RateLimited
        } else if outcome.errors.is_empty() {
            ChannelState::Listening
        } else {
            ChannelState::Error
        });
        status.login = Some(owner.clone());
        status.checked_at = Some(now_ms());
        status.resumes_at = outcome.limited_until;
        status.message = (!outcome.errors.is_empty()).then(|| outcome.errors.join("\n"));
        set_statuses(inner, &bots, &active, &status);
        if let Some(until) = outcome.limited_until {
            inner.paused_until = Some(until);
            inner.limited_in_a_row += 1;
        } else {
            inner.limited_in_a_row = 0;
        }
        if outcome.unreachable {
            inner.failed_in_a_row += 1;
        } else {
            inner.failed_in_a_row = 0;
        }
        match (outcome.limited_until, inner.failed_in_a_row) {
            (Some(until), _) => until - now_ms(),
            (None, 0) => POLL_MS,
            (None, failures) => api::retry_after(failures - 1) * 1000,
        }
    })?;
    channels.save(app)?;
    let _ = app.emit(STATUS_EVENT, ());
    if outcome.requests {
        let _ = app.emit(REQUESTS_EVENT, ());
    }
    Ok(wait.max(1_000))
}

#[derive(Default)]
struct Outcome {
    requests: bool,
    limited_until: Option<i64>,
    errors: Vec<String>,
    // gh could not reach GitHub at all, which backs the next pass off.
    unreachable: bool,
}

enum Step {
    Next,
    Stop,
}

async fn poll_repo(
    app: &AppHandle,
    channels: &GithubChannels,
    bot: &Bot,
    repo: &str,
    owner: &str,
    outcome: &mut Outcome,
) -> AppResult<Step> {
    for endpoint in events::endpoints(bot, repo) {
        let now = now_ms();
        let (path, etag, limited_in_a_row) = channels.with(app, |inner, file| {
            let cursor = file.bot(&bot.id).repo(repo, now);
            let since = cursor.since(endpoint.key(), now);
            (
                endpoint.path(repo, &since),
                cursor.etag(endpoint.key()).map(str::to_string),
                inner.limited_in_a_row,
            )
        })?;
        let response = match api::get(&path, etag.as_deref()).await {
            Ok(response) => response,
            Err(error) => {
                outcome.errors.push(format!("{repo}: {error}"));
                outcome.unreachable = true;
                return Ok(Step::Stop);
            }
        };
        match api::verdict(&response, now / 1000, limited_in_a_row) {
            Verdict::RateLimited { until } => {
                outcome.limited_until = Some(until * 1000);
                return Ok(Step::Stop);
            }
            Verdict::Failed => {
                if response.status == 401 {
                    channels.with(app, |inner, _| inner.owner = None)?;
                }
                outcome
                    .errors
                    .push(format!("{repo}: {}", response.message()));
                return Ok(Step::Next);
            }
            Verdict::Go => {}
        }
        if response.not_modified() {
            continue;
        }
        let json = response.json()?;
        let found = events::happenings(endpoint, repo, &bot.handle, &json);
        let newest = if endpoint.uses_since() {
            events::newest_update(&json)
        } else {
            None
        };
        let etag = response.header("etag").map(str::to_string);
        let added = channels.with(app, |_, file| {
            let mut fresh = Vec::new();
            let cursor = file.bot(&bot.id).repo(repo, now);
            for happening in found {
                if cursor.is_new(&happening.key, happening.at, now) {
                    cursor.mark(&happening.key, happening.at);
                    fresh.push(happening);
                }
            }
            cursor.advance(endpoint.key(), newest, etag);
            let mut added = false;
            for happening in fresh {
                for route in events::route(bot, Some(owner), &happening) {
                    added |= admit_route(file, bot, &happening, route, now);
                }
            }
            added
        })?;
        outcome.requests |= added;
    }
    Ok(Step::Next)
}

fn role_of(admission: Option<&Admission>) -> Option<AskerRole> {
    admission.map(|admission| match admission {
        Admission::Owner { .. } => AskerRole::Owner,
        Admission::Asker { .. } => AskerRole::Asker,
    })
}

// Returns whether a request was queued for the web view.
fn admit_route(
    file: &mut ChannelFile,
    bot: &Bot,
    happening: &Happening,
    route: Route,
    now: i64,
) -> bool {
    let activity = |kind, detail: Option<String>| Activity {
        at: now,
        kind,
        login: happening.author.clone(),
        reference: happening.reference(),
        url: happening.url.clone(),
        detail,
    };
    let shown = happening
        .text
        .as_deref()
        .map(|text| prompt::clip(text.trim(), prompt::SHOWN_MAX_CHARS));
    let request =
        |trigger_id, admission: Option<&Admission>, access, prompt, reply| ChannelRequest {
            id: uuid::Uuid::new_v4().to_string(),
            bot_id: bot.id.clone(),
            trigger_id,
            event: happening.event,
            requester: happening.author.clone(),
            asker: role_of(admission),
            access,
            repo: happening.repo.clone(),
            number: happening.number,
            url: happening.url.clone(),
            text: shown.clone(),
            prompt,
            reply,
            received_at: now,
            state: RequestState::Queued,
        };
    match route {
        Route::Dropped => {
            file.bot(&bot.id).log(activity(ActivityKind::Dropped, None));
            false
        }
        Route::Request { admission } => {
            let text = prompt::request_prompt(happening, &admission, &bot.name);
            file.push_request(request(
                None,
                Some(&admission),
                admission.access(),
                text,
                happening.number.is_some(),
            ));
            file.bot(&bot.id)
                .log(activity(ActivityKind::Received, None));
            true
        }
        Route::Fire {
            trigger_id,
            admission,
            access,
        } => {
            let Some(trigger) = bot.triggers.iter().find(|trigger| trigger.id == trigger_id) else {
                return false;
            };
            let reply = happening.event == GithubEvent::Mentioned && happening.number.is_some();
            let text = prompt::trigger_prompt(
                trigger,
                happening,
                admission.as_ref(),
                access,
                reply,
                &bot.name,
            );
            file.push_request(request(
                Some(trigger_id),
                admission.as_ref(),
                access,
                text,
                reply,
            ));
            file.bot(&bot.id).log(activity(
                ActivityKind::TriggerFired,
                Some(trigger.name.clone()),
            ));
            true
        }
    }
}

#[tauri::command]
pub async fn bots_github_status(
    app: AppHandle,
    channels: State<'_, GithubChannels>,
) -> AppResult<HashMap<String, ChannelStatus>> {
    channels.with(&app, |inner, _| inner.statuses.clone())
}

#[tauri::command]
pub async fn bots_github_check_now(channels: State<'_, GithubChannels>) -> AppResult<()> {
    channels.poll_soon();
    Ok(())
}

#[tauri::command]
pub async fn bots_activity(
    app: AppHandle,
    channels: State<'_, GithubChannels>,
    bot_id: String,
) -> AppResult<Vec<Activity>> {
    channels.with(&app, |_, file| {
        file.bots
            .get(&bot_id)
            .map(|channels| channels.activity.clone())
            .unwrap_or_default()
    })
}

// Each queued request is handed out once; the web view posts it into the bot's chat or starts its trigger.
#[tauri::command]
pub async fn bots_requests_take(
    app: AppHandle,
    channels: State<'_, GithubChannels>,
) -> AppResult<Vec<ChannelRequest>> {
    let taken = channels.with(&app, |_, file| file.take_queued())?;
    if !taken.is_empty() {
        channels.save(&app)?;
    }
    Ok(taken)
}

// `text` is the bot's answer, or None when its turn failed or was stopped. Resolves to the posted comment's URL.
#[tauri::command]
pub async fn bots_github_reply(
    app: AppHandle,
    memory: State<'_, Memory>,
    channels: State<'_, GithubChannels>,
    request_id: String,
    text: Option<String>,
) -> AppResult<Option<String>> {
    let text = text.filter(|text| !text.trim().is_empty());
    let Some(request) = channels.with(&app, |_, file| {
        file.claim_reply(&request_id, text.is_some())
    })??
    else {
        return Ok(None);
    };
    let store = super::open_store(&app, &memory)?;
    let bot_id = request.bot_id.clone();
    let bot = blocking(move || store.get(&bot_id)).await;
    let reference = match request.number {
        Some(number) => format!("{}#{number}", request.repo),
        None => request.repo.clone(),
    };
    let log = |kind, url: String, detail: Option<String>| Activity {
        at: now_ms(),
        kind,
        login: request.requester.clone(),
        reference: reference.clone(),
        url,
        detail,
    };
    let entry = match (&text, request.state, request.number, bot) {
        (Some(text), RequestState::Answered, Some(number), Ok(bot)) => {
            let body =
                prompt::reply_body(text, &bot.name, &bot.handle, request.requester.as_deref());
            match api::post_comment(&request.repo, number, &body).await {
                Ok(url) => log(
                    ActivityKind::Answered,
                    url.clone().unwrap_or_else(|| request.url.clone()),
                    url,
                ),
                Err(error) => log(
                    ActivityKind::ReplyFailed,
                    request.url.clone(),
                    Some(error.to_string()),
                ),
            }
        }
        _ if !request.reply => return Ok(None),
        _ => log(ActivityKind::NotAnswered, request.url.clone(), None),
    };
    let posted = (entry.kind == ActivityKind::Answered).then(|| entry.url.clone());
    let failure =
        (entry.kind == ActivityKind::ReplyFailed).then(|| entry.detail.clone().unwrap_or_default());
    channels.with(&app, |_, file| file.bot(&request.bot_id).log(entry))?;
    channels.save(&app)?;
    let _ = app.emit(STATUS_EVENT, ());
    match failure {
        Some(error) => Err(AppError::msg(error)),
        None => Ok(posted),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::agents::Access;
    use crate::bots::access::{Asker, Channel, GithubChannel};
    use events::Endpoint;

    fn bot() -> Bot {
        Bot {
            id: "b1".into(),
            handle: "moss".into(),
            name: "Moss".into(),
            instance_id: "claude:default".into(),
            model: None,
            home_folder: "/h/moss".into(),
            projects: vec![],
            access_owner: Access::Auto,
            access_others_max: Access::Supervised,
            paused: false,
            created_at: 0,
            triggers: vec![],
            askers: vec![Asker {
                login: "ana-k".into(),
                channels: vec![Channel::Github],
                max_access: Access::Supervised,
                can_ask_for: String::new(),
            }],
            github: GithubChannel {
                enabled: true,
                repos: vec!["rs/cors".into()],
            },
            face: None,
            look_around: Default::default(),
            notify: Default::default(),
            starter_triggers: vec![],
        }
    }

    #[test]
    fn only_people_on_who_can_ask_leave_a_request_for_the_agent() {
        let path = format!(
            "{}/tests/fixtures/bots/issue-comments.json",
            env!("CARGO_MANIFEST_DIR")
        );
        let json = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        let bot = bot();
        let mut file = ChannelFile::default();
        for happening in events::happenings(Endpoint::Comments, "rs/cors", "moss", &json) {
            for route in events::route(&bot, Some("narangerelt"), &happening) {
                admit_route(&mut file, &bot, &happening, route, 10);
            }
        }
        let queued = file.take_queued();
        assert_eq!(queued.len(), 2);
        assert!(
            queued
                .iter()
                .all(|request| request.requester.as_deref() == Some("ana-k"))
        );
        assert!(
            queued
                .iter()
                .all(|request| request.access == Access::Supervised && request.reply)
        );
        assert!(
            queued
                .iter()
                .all(|request| !request.prompt.contains("tomasz"))
        );
        let dropped: Vec<Option<&str>> = file.bots["b1"]
            .activity
            .iter()
            .filter(|entry| entry.kind == ActivityKind::Dropped)
            .map(|entry| entry.login.as_deref())
            .collect();
        assert_eq!(dropped, vec![Some("vercel[bot]"), Some("tomasz")]);
    }
}
