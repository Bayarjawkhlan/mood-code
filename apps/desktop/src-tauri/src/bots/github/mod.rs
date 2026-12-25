mod cursor;
pub(super) mod prompt;
mod routes;

use std::collections::{BTreeMap, HashMap};
use std::path::PathBuf;
use std::sync::Mutex;

use futures_util::future::BoxFuture;
use tauri::{AppHandle, Emitter, Manager, State};

use super::access::Admission;
use super::services::BotServices;
use super::store::Bot;
use super::triggers::{Trigger, TriggerWhen};
use crate::agents::Access;
use crate::automation::events::test_happening;
use crate::automation::github::cursor::RepoCursor;
use crate::automation::github::events::{GithubEvent, Happening};
use crate::automation::github::{Found, GithubPoller, PollState, PollStatus, Source, Watch, api};
use crate::automation::outside::clip;
use crate::error::{AppError, AppResult, blocking};
use crate::memory::Memory;
use cursor::ChannelFile;
pub use cursor::{Activity, ChannelRequest};
pub(super) use cursor::{ActivityKind, AskerRole, RequestState, TestEvent};
use routes::Route;
pub use routes::known_repos;

const REQUESTS_EVENT: &str = "bot-requests";
const STATUS_EVENT: &str = "bots-github-changed";

#[derive(Default)]
struct Inner {
    file: Option<ChannelFile>,
    path: Option<PathBuf>,
    statuses: HashMap<String, PollStatus>,
    // The bots of the pass under way, with what each watched when it started.
    bots: Vec<Bot>,
    requests: bool,
}

#[derive(Default)]
pub struct GithubChannels {
    inner: Mutex<Inner>,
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
}

fn now_ms() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

async fn load_bots(app: &AppHandle) -> AppResult<Vec<Bot>> {
    let store = super::open_store(app, &app.state::<Memory>())?;
    blocking(move || store.list()).await
}

fn set_statuses(inner: &mut Inner, status: &PollStatus) {
    inner.statuses = inner
        .bots
        .iter()
        .map(|bot| {
            let status = if bot.paused {
                PollStatus::of(PollState::Paused)
            } else if routes::watched_repos(bot).is_empty() {
                PollStatus::of(PollState::Off)
            } else {
                status.clone()
            };
            (bot.id.clone(), status)
        })
        .collect();
}

pub struct BotSource;

impl Source for BotSource {
    fn watches<'a>(&'a self, app: &'a AppHandle) -> BoxFuture<'a, AppResult<Vec<Watch>>> {
        Box::pin(async move {
            let bots = load_bots(app).await?;
            let watched: BTreeMap<String, Vec<String>> = bots
                .iter()
                .map(|bot| (bot.id.clone(), routes::watched_repos(bot)))
                .collect();
            let watches = bots
                .iter()
                .filter(|bot| !watched[&bot.id].is_empty())
                .map(|bot| Watch {
                    id: bot.id.clone(),
                    handle: bot.handle.clone(),
                    repos: watched[&bot.id]
                        .iter()
                        .map(|repo| (repo.clone(), routes::endpoints(bot, repo)))
                        .collect(),
                })
                .collect();
            let known = bots
                .iter()
                .map(|bot| (bot.id.clone(), routes::known_repos(bot)))
                .collect();
            app.state::<GithubChannels>().with(app, |inner, file| {
                file.keep(&known);
                inner.bots = bots;
            })?;
            Ok(watches)
        })
    }

    fn cursor(&self, app: &AppHandle, watch: &str, repo: &str, now: i64) -> AppResult<RepoCursor> {
        app.state::<GithubChannels>()
            .with(app, |_, file| file.bot(watch).repo(repo, now).clone())
    }

    fn needs_pull(&self, app: &AppHandle, happening: &Happening) -> bool {
        app.state::<GithubChannels>()
            .with(app, |inner, _| {
                inner
                    .bots
                    .iter()
                    .any(|bot| routes::needs_pull(bot, happening))
            })
            .unwrap_or(false)
    }

    fn found(
        &self,
        app: &AppHandle,
        watch: &str,
        repo: &str,
        login: &str,
        found: Found,
    ) -> AppResult<()> {
        app.state::<GithubChannels>().with(app, |inner, file| {
            found.advance(file.bot(watch).repo(repo, found.now));
            let Some(bot) = inner.bots.iter().find(|bot| bot.id == watch) else {
                return;
            };
            for happening in &found.fresh {
                for route in routes::route(bot, Some(login), happening) {
                    inner.requests |= admit_route(file, bot, happening, route, found.now);
                }
            }
        })
    }

    fn settled(&self, app: &AppHandle, status: &PollStatus) -> AppResult<()> {
        let channels = app.state::<GithubChannels>();
        let requests = channels.with(app, |inner, file| {
            for channels in file.bots.values_mut() {
                for cursor in channels.repos.values_mut() {
                    cursor.prune(now_ms());
                }
            }
            set_statuses(inner, status);
            std::mem::take(&mut inner.requests)
        })?;
        channels.save(app)?;
        let _ = app.emit(STATUS_EVENT, ());
        if requests {
            let _ = app.emit(REQUESTS_EVENT, ());
        }
        Ok(())
    }
}

pub(super) fn role_of(admission: Option<&Admission>) -> Option<AskerRole> {
    admission.map(|admission| match admission {
        Admission::OwnerAccount => AskerRole::Owner,
        Admission::OwnEvent => AskerRole::OwnEvent,
        Admission::Asker { .. } => AskerRole::Asker,
    })
}

fn request_of(
    bot: &Bot,
    happening: &Happening,
    trigger_id: Option<String>,
    admission: Option<&Admission>,
    access: Access,
    prompt: String,
    now: i64,
) -> ChannelRequest {
    let shown = |text: &Option<String>| {
        text.as_deref()
            .map(|text| clip(text.trim(), prompt::SHOWN_MAX_CHARS))
    };
    ChannelRequest {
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
        text: shown(&happening.text),
        title: shown(&happening.title),
        prompt,
        reply: happening.event == GithubEvent::Mentioned && happening.number.is_some(),
        received_at: now,
        state: RequestState::Queued,
        test: None,
    }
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
    match route {
        Route::Dropped => {
            file.bot(&bot.id).log(activity(ActivityKind::Dropped, None));
            false
        }
        Route::Request { admission } => {
            let text = prompt::request_prompt(happening, &admission, &bot.name);
            let access = admission.access();
            file.push_request(request_of(
                bot,
                happening,
                None,
                Some(&admission),
                access,
                text,
                now,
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
                None,
            );
            file.push_request(request_of(
                bot,
                happening,
                Some(trigger_id),
                admission.as_ref(),
                access,
                text,
                now,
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
) -> AppResult<HashMap<String, PollStatus>> {
    channels.with(&app, |inner, _| inner.statuses.clone())
}

#[tauri::command]
pub async fn bots_github_check_now(poller: State<'_, GithubPoller>) -> AppResult<()> {
    poller.poll_soon();
    Ok(())
}

#[tauri::command]
pub async fn bots_activity(
    app: AppHandle,
    channels: State<'_, GithubChannels>,
    services: State<'_, BotServices>,
    bot_id: String,
) -> AppResult<Vec<Activity>> {
    let mut activity = channels.with(&app, |_, file| {
        file.bots
            .get(&bot_id)
            .map(|channels| channels.activity.clone())
            .unwrap_or_default()
    })?;
    activity.extend(services.activity(&bot_id));
    activity.sort_by_key(|entry| std::cmp::Reverse(entry.at));
    Ok(activity)
}

#[tauri::command]
pub async fn bots_requests_take(
    app: AppHandle,
    channels: State<'_, GithubChannels>,
) -> AppResult<Vec<ChannelRequest>> {
    channels.with(&app, |_, file| file.queued())
}

#[tauri::command]
pub async fn bots_requests_done(
    app: AppHandle,
    channels: State<'_, GithubChannels>,
    ids: Vec<String>,
) -> AppResult<()> {
    channels.with(&app, |_, file| file.delivered(&ids))?;
    channels.save(&app)
}

// What a trigger's event would post now: the newest one on GitHub that fits, or made-up values. Nothing is replied to.
#[tauri::command]
pub async fn bots_trigger_test(
    app: AppHandle,
    memory: State<'_, Memory>,
    bot_id: String,
    trigger_id: String,
) -> AppResult<ChannelRequest> {
    let store = super::open_store(&app, &memory)?;
    let bot = blocking(move || store.get(&bot_id)).await?;
    let trigger = bot
        .triggers
        .iter()
        .find(|trigger| trigger.id == trigger_id)
        .ok_or_else(|| AppError::msg("That trigger no longer exists"))?;
    let TriggerWhen::Github {
        event,
        repos,
        filters,
    } = &trigger.when
    else {
        return Err(AppError::msg("Only a GitHub trigger has an event"));
    };
    let (happening, is_sample) = test_happening(*event, repos, filters, &bot.handle).await;
    let owner = api::signed_in_login().await.ok();
    Ok(test_request(
        &bot,
        trigger,
        &happening,
        is_sample,
        owner.as_deref(),
        now_ms(),
    ))
}

fn test_request(
    bot: &Bot,
    trigger: &Trigger,
    happening: &Happening,
    is_sample: bool,
    owner: Option<&str>,
    now: i64,
) -> ChannelRequest {
    let test = if is_sample {
        TestEvent::Sample
    } else {
        TestEvent::Real
    };
    let (admission, access) = routes::standing(bot, trigger, owner, happening);
    let text = prompt::trigger_prompt(
        trigger,
        happening,
        admission.as_ref(),
        access,
        false,
        &bot.name,
        Some(test),
    );
    ChannelRequest {
        reply: false,
        state: RequestState::Delivered,
        test: Some(test),
        ..request_of(
            bot,
            happening,
            Some(trigger.id.clone()),
            admission.as_ref(),
            access,
            text,
            now,
        )
    }
}

// The request stays open: its answer comes when its turn has run.
#[tauri::command]
pub async fn bots_github_queued(
    app: AppHandle,
    memory: State<'_, Memory>,
    channels: State<'_, GithubChannels>,
    request_id: String,
) -> AppResult<()> {
    let Some(request) = channels.with(&app, |_, file| file.unanswered(&request_id).cloned())?
    else {
        return Ok(());
    };
    let Some(number) = request.number.filter(|_| request.reply) else {
        return Ok(());
    };
    let store = super::open_store(&app, &memory)?;
    let bot = blocking(move || store.get(&request.bot_id)).await?;
    let body = prompt::reply_body(
        prompt::QUEUED,
        None,
        &bot.name,
        &bot.handle,
        request.requester.as_deref(),
    );
    api::post_comment(&request.repo, number, &body).await?;
    Ok(())
}

// `text` is the bot's answer, or None when its turn failed or was stopped. Resolves to the posted comment's URL.
#[tauri::command]
pub async fn bots_github_reply(
    app: AppHandle,
    memory: State<'_, Memory>,
    channels: State<'_, GithubChannels>,
    request_id: String,
    text: Option<String>,
    note: Option<String>,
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
            let body = prompt::reply_body(
                text,
                note.as_deref(),
                &bot.name,
                &bot.handle,
                request.requester.as_deref(),
            );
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
    use crate::automation::github::events::{Endpoint, happenings};
    use crate::bots::access::{Asker, Channel, GithubChannel};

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
                ..GithubChannel::default()
            },
            face: None,
            look_around: Default::default(),
            notify: Default::default(),
            starter_triggers: vec![],
            open_reads: false,
            people: vec![],
            commits_work: true,
            kept_triggers: vec![],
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
        for happening in happenings(Endpoint::Comments, "rs/cors", "moss", &json) {
            for route in routes::route(&bot, Some("narangerelt"), &happening) {
                admit_route(&mut file, &bot, &happening, route, 10);
            }
        }
        let queued = file.queued();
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

    #[test]
    fn a_test_is_filled_like_the_real_thing_and_is_never_answered() {
        let trigger = Trigger {
            id: "m".into(),
            name: "Mentions".into(),
            when: TriggerWhen::Github {
                event: GithubEvent::Mentioned,
                repos: vec!["rs/cors".into()],
                filters: vec![],
            },
            prompt: "Answer {url}.".into(),
            work_in: crate::bots::triggers::WorkIn::Chat,
            access: Access::Auto,
            enabled: true,
            overlap: crate::bots::triggers::Overlap::Wait,
            retries: 0,
            proposal: None,
            pull_requests_in: None,
            anchor_at: 0,
            created_at: 0,
        };
        let sample = Happening::sample(GithubEvent::Mentioned, "rs/cors", 5);
        let made = test_request(&bot(), &trigger, &sample, true, Some("narangerelt"), 9);
        assert_eq!(
            (made.test, made.reply, made.access),
            (Some(TestEvent::Sample), false, Access::Supervised)
        );
        assert!(
            made.prompt
                .contains("Answer https://github.com/rs/cors/pulls.")
        );
        let real = test_request(&bot(), &trigger, &sample, false, Some("narangerelt"), 9);
        assert_eq!(
            (real.test, real.access),
            (Some(TestEvent::Real), Access::Supervised)
        );
    }
}
