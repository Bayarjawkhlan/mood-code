use std::collections::BTreeSet;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use futures_util::future::BoxFuture;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::sync::{Notify, Semaphore};

use super::github::cursor::{RepoCursor, cursor_of};
use super::github::events::{Endpoint, GithubEvent, Happening, happenings, repo_of, same_repo};
use super::github::filters::{self, Filter};
use super::github::{Found, GithubPoller, PollState, PollStatus, Source, Watch, api};
use super::outside::clip;
use super::prompt::{self, FilledPrompt, PromptParts};
use super::rules::StandingRule;
use super::store::{AutomationFile, EventSource, StoredEvent, file_path};
use super::web_call::{self, Gate, Taken};
use crate::app::store::data_dir;
use crate::error::{AppError, AppResult};

const EVENTS_EVENT: &str = "automation-events";
const STATUS_EVENT: &str = "automation-status";
const WATCH: &str = "automations";
const SHOWN_MAX: usize = 300;
const REPOS_MAX: usize = 20;
const PORT_RETRY: Duration = Duration::from_secs(20);

#[derive(Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct GithubTrigger {
    id: String,
    event: GithubEvent,
    repos: Vec<String>,
    #[serde(default)]
    filters: Vec<Filter>,
    // Unix ms; what happened before it is not this trigger's.
    anchor_at: i64,
}

#[derive(Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AutomationWatch {
    id: String,
    github: Vec<GithubTrigger>,
    // The web call trigger's id, when there is one.
    web_call: Option<String>,
}

#[derive(Serialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WebCallStatus {
    port: Option<u16>,
    listening: bool,
    message: Option<String>,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AutomationStatus {
    github: PollStatus,
    web_call: WebCallStatus,
    // Automations that have a web call token.
    tokens: Vec<String>,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AutomationEvent {
    id: String,
    schedule_id: String,
    trigger_id: String,
    received_at: i64,
    sample: bool,
    // None for a web call.
    event: Option<GithubEvent>,
    title: Option<String>,
    text: Option<String>,
    url: Option<String>,
    reference: Option<String>,
    author: Option<String>,
}

fn shown(event: &StoredEvent) -> AutomationEvent {
    let line = |text: &Option<String>| {
        text.as_deref()
            .map(|text| clip(text.trim(), SHOWN_MAX))
            .filter(|text| !text.is_empty())
    };
    let base = AutomationEvent {
        id: event.id.clone(),
        schedule_id: event.schedule_id.clone(),
        trigger_id: event.trigger_id.clone(),
        received_at: event.received_at,
        sample: event.sample,
        event: None,
        title: None,
        text: None,
        url: None,
        reference: None,
        author: None,
    };
    match &event.source {
        EventSource::WebCall { text } => AutomationEvent {
            text: line(text),
            ..base
        },
        EventSource::Github { happening } => AutomationEvent {
            event: Some(happening.event),
            title: line(&happening.title),
            text: line(&happening.text),
            url: Some(happening.url.clone()),
            reference: Some(happening.reference()),
            author: happening.author.clone(),
            ..base
        },
    }
}

#[derive(Default)]
struct Inner {
    file: Option<AutomationFile>,
    path: Option<PathBuf>,
    // None until the page has sent its list: nothing is watched, and no cursor is dropped, before that.
    watches: Option<Vec<AutomationWatch>>,
    github: Option<PollStatus>,
    web_call: WebCallStatus,
    fresh: bool,
}

#[derive(Default)]
pub struct Automations {
    inner: Mutex<Inner>,
    web_call_changed: Notify,
}

fn now_ms() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

impl Automations {
    fn with<T>(
        &self,
        app: &AppHandle,
        task: impl FnOnce(&mut Inner, &mut AutomationFile) -> T,
    ) -> AppResult<T> {
        let mut inner = self
            .inner
            .lock()
            .map_err(|_| AppError::msg("The automations are unavailable"))?;
        if inner.file.is_none() {
            let path = file_path(&data_dir(app)?);
            inner.file = Some(AutomationFile::load(&path));
            inner.path = Some(path);
        }
        let mut file = inner.file.take().unwrap_or_default();
        let result = task(&mut inner, &mut file);
        inner.file = Some(file);
        Ok(result)
    }

    fn change<T>(
        &self,
        app: &AppHandle,
        task: impl FnOnce(&mut Inner, &mut AutomationFile) -> T,
    ) -> AppResult<T> {
        self.with(app, |inner, file| {
            let result = task(inner, file);
            match inner.path.clone() {
                Some(path) => file.save(&path).map(|()| result),
                None => Ok(result),
            }
        })?
    }

    pub fn rules(&self, app: &AppHandle, schedule_id: &str) -> AppResult<Vec<StandingRule>> {
        self.with(app, |_, file| {
            file.rules.get(schedule_id).cloned().unwrap_or_default()
        })
    }

    pub fn change_rules(
        &self,
        app: &AppHandle,
        schedule_id: &str,
        task: impl FnOnce(&mut AutomationFile),
    ) -> AppResult<Vec<StandingRule>> {
        self.change(app, |_, file| {
            task(file);
            file.rules.get(schedule_id).cloned().unwrap_or_default()
        })
    }

    pub fn forget(&self, app: &AppHandle, schedule_id: &str) -> AppResult<()> {
        self.change(app, |_, file| file.forget(schedule_id))
    }
}

fn watched(watches: &[AutomationWatch]) -> Vec<(String, Vec<Endpoint>)> {
    let mut repos: Vec<(String, Vec<Endpoint>)> = Vec::new();
    for trigger in watches.iter().flat_map(|watch| &watch.github) {
        for repo in &trigger.repos {
            let endpoints = trigger.event.endpoints();
            match repos.iter_mut().find(|(known, _)| same_repo(known, repo)) {
                Some((_, wanted)) => wanted.extend(endpoints),
                None => repos.push((repo.clone(), endpoints.to_vec())),
            }
        }
    }
    for (_, endpoints) in &mut repos {
        endpoints.sort();
        endpoints.dedup();
    }
    repos
}

fn matched<'a>(
    watches: &'a [AutomationWatch],
    happening: &'a Happening,
    login: &'a str,
) -> impl Iterator<Item = (&'a str, &'a str)> {
    watches.iter().flat_map(move |watch| {
        watch
            .github
            .iter()
            .filter(move |trigger| {
                happening.at >= trigger.anchor_at
                    && filters::matches(
                        trigger.event,
                        &trigger.repos,
                        &trigger.filters,
                        happening,
                        Some(login),
                    )
            })
            // One event starts an automation once, however many of its triggers it fits.
            .take(1)
            .map(move |trigger| (watch.id.as_str(), trigger.id.as_str()))
    })
}

pub struct AutomationSource;

impl Source for AutomationSource {
    fn watches<'a>(&'a self, app: &'a AppHandle) -> BoxFuture<'a, AppResult<Vec<Watch>>> {
        Box::pin(async move {
            app.state::<Automations>().with(app, |inner, file| {
                let Some(watches) = &inner.watches else {
                    return Vec::new();
                };
                let repos = watched(watches);
                // A repository watched again later starts from then, not from the gap.
                file.repos
                    .retain(|repo, _| repos.iter().any(|(known, _)| same_repo(known, repo)));
                if repos.is_empty() {
                    return Vec::new();
                }
                vec![Watch {
                    id: WATCH.to_string(),
                    handle: String::new(),
                    repos,
                }]
            })
        })
    }

    fn cursor(&self, app: &AppHandle, _: &str, repo: &str, now: i64) -> AppResult<RepoCursor> {
        app.state::<Automations>()
            .with(app, |_, file| cursor_of(&mut file.repos, repo, now).clone())
    }

    fn needs_pull(&self, app: &AppHandle, happening: &Happening) -> bool {
        app.state::<Automations>()
            .with(app, |inner, _| {
                inner
                    .watches
                    .iter()
                    .flatten()
                    .flat_map(|watch| &watch.github)
                    .any(|trigger| {
                        trigger.event == happening.event
                            && filters::needs_pull(&trigger.filters, happening)
                    })
            })
            .unwrap_or(false)
    }

    fn found(
        &self,
        app: &AppHandle,
        _: &str,
        repo: &str,
        login: &str,
        found: Found,
    ) -> AppResult<()> {
        app.state::<Automations>().with(app, |inner, file| {
            found.advance(cursor_of(&mut file.repos, repo, found.now));
            let watches = inner.watches.clone().unwrap_or_default();
            for happening in &found.fresh {
                for (schedule_id, trigger_id) in matched(&watches, happening, login) {
                    inner.fresh = true;
                    file.push_event(StoredEvent {
                        id: uuid::Uuid::new_v4().to_string(),
                        schedule_id: schedule_id.to_string(),
                        trigger_id: trigger_id.to_string(),
                        received_at: found.now,
                        handled: false,
                        sample: false,
                        source: EventSource::Github {
                            happening: Box::new(happening.clone()),
                        },
                    });
                }
            }
        })
    }

    fn settled(&self, app: &AppHandle, status: &PollStatus) -> AppResult<()> {
        let fresh = app.state::<Automations>().change(app, |inner, file| {
            for cursor in file.repos.values_mut() {
                cursor.prune(now_ms());
            }
            let active = inner
                .watches
                .iter()
                .flatten()
                .any(|watch| !watch.github.is_empty());
            inner.github = Some(if active {
                status.clone()
            } else {
                PollStatus::of(PollState::Off)
            });
            std::mem::take(&mut inner.fresh)
        })?;
        let _ = app.emit(STATUS_EVENT, ());
        if fresh {
            let _ = app.emit(EVENTS_EVENT, ());
        }
        Ok(())
    }
}

struct AppGate(AppHandle);

fn web_call_trigger(watches: Option<&Vec<AutomationWatch>>, id: &str) -> Option<String> {
    watches?
        .iter()
        .find(|watch| watch.id == id)?
        .web_call
        .clone()
}

impl Gate for AppGate {
    fn is_authorized(&self, id: &str, token: &str) -> bool {
        self.0
            .state::<Automations>()
            .with(&self.0, |inner, file| {
                let known = web_call::is_authorized(&file.web_calls, id, token);
                known && web_call_trigger(inner.watches.as_ref(), id).is_some()
            })
            .unwrap_or(false)
    }

    fn take(&self, id: &str, text: Option<String>) -> Taken {
        let now = now_ms();
        let taken = self
            .0
            .state::<Automations>()
            .change(&self.0, |inner, file| {
                let Some(trigger_id) = web_call_trigger(inner.watches.as_ref(), id) else {
                    return Taken::Failed;
                };
                if let Err(retry_after) = web_call::count_call(&mut file.web_calls, id, now) {
                    return Taken::TooMany { retry_after };
                }
                file.push_event(StoredEvent {
                    id: uuid::Uuid::new_v4().to_string(),
                    schedule_id: id.to_string(),
                    trigger_id,
                    received_at: now,
                    handled: false,
                    sample: false,
                    source: EventSource::WebCall { text },
                });
                Taken::Queued
            })
            .unwrap_or(Taken::Failed);
        if taken == Taken::Queued {
            let _ = self.0.emit(EVENTS_EVENT, ());
        }
        taken
    }
}

fn set_web_call(app: &AppHandle, status: WebCallStatus) {
    let changed = app.state::<Automations>().with(app, |inner, _| {
        let changed = inner.web_call != status;
        inner.web_call = status;
        changed
    });
    if changed.unwrap_or(false) {
        let _ = app.emit(STATUS_EVENT, ());
    }
}

fn web_calls_wanted(app: &AppHandle) -> bool {
    app.state::<Automations>()
        .with(app, |inner, _| {
            inner
                .watches
                .iter()
                .flatten()
                .any(|watch| watch.web_call.is_some())
        })
        .unwrap_or(false)
}

// Nothing listens while no automation that is on has a web call trigger.
pub fn start_web_calls(app: &AppHandle) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let automations = app.state::<Automations>();
        let gate: Arc<dyn Gate> = Arc::new(AppGate(app.clone()));
        let slots = Arc::new(Semaphore::new(web_call::CONNECTIONS_MAX));
        loop {
            let saved = automations
                .with(&app, |_, file| file.web_calls.port)
                .unwrap_or_default();
            if !web_calls_wanted(&app) {
                set_web_call(
                    &app,
                    WebCallStatus {
                        port: saved,
                        ..WebCallStatus::default()
                    },
                );
                automations.web_call_changed.notified().await;
                continue;
            }
            let (listener, port) = match web_call::bind(saved).await {
                Ok(bound) => bound,
                Err(error) => {
                    set_web_call(
                        &app,
                        WebCallStatus {
                            port: saved,
                            listening: false,
                            message: Some(error.to_string()),
                        },
                    );
                    tokio::select! {
                        () = tokio::time::sleep(PORT_RETRY) => {}
                        () = automations.web_call_changed.notified() => {}
                    }
                    continue;
                }
            };
            if saved != Some(port)
                && let Err(error) =
                    automations.change(&app, |_, file| file.web_calls.port = Some(port))
            {
                eprintln!("The web call port could not be saved: {error}");
            }
            set_web_call(
                &app,
                WebCallStatus {
                    port: Some(port),
                    listening: true,
                    message: None,
                },
            );
            while web_calls_wanted(&app) {
                tokio::select! {
                    () = web_call::accept(&listener, port, Arc::clone(&gate), &slots) => {}
                    () = automations.web_call_changed.notified() => {}
                }
            }
        }
    });
}

// Every automation that is on, each time one changes. Repositories that are not `owner/name` never reach a `gh` call.
#[tauri::command]
pub async fn automation_sync(
    app: AppHandle,
    state: State<'_, Automations>,
    poller: State<'_, GithubPoller>,
    watches: Vec<AutomationWatch>,
) -> AppResult<()> {
    let watches: Vec<AutomationWatch> = watches
        .into_iter()
        .map(|mut watch| {
            for trigger in &mut watch.github {
                trigger.repos = trigger
                    .repos
                    .iter()
                    .filter_map(|repo| repo_of(repo).ok())
                    .take(REPOS_MAX)
                    .collect();
            }
            watch
        })
        .collect();
    let read_now = state.with(&app, |inner, _| {
        let triggers = |watches: &[AutomationWatch]| {
            watches
                .iter()
                .flat_map(|watch| watch.github.iter().cloned())
                .collect::<Vec<_>>()
        };
        let before = triggers(inner.watches.as_deref().unwrap_or_default());
        let after = triggers(&watches);
        inner.watches = Some(watches);
        after != before
    })?;
    state.web_call_changed.notify_one();
    if read_now {
        poller.poll_soon();
    }
    Ok(())
}

// Events stay in the list until the page says it saved what it made of them.
#[tauri::command]
pub async fn automation_events_take(
    app: AppHandle,
    state: State<'_, Automations>,
) -> AppResult<Vec<AutomationEvent>> {
    state.with(&app, |_, file| {
        file.events
            .iter()
            .filter(|event| !event.handled)
            .map(shown)
            .collect()
    })
}

#[tauri::command]
pub async fn automation_events_done(
    app: AppHandle,
    state: State<'_, Automations>,
    ids: Vec<String>,
) -> AppResult<()> {
    let ids: BTreeSet<String> = ids.into_iter().collect();
    state.change(&app, |_, file| {
        for event in &mut file.events {
            event.handled |= ids.contains(&event.id);
        }
    })
}

#[tauri::command]
pub async fn automation_status(
    app: AppHandle,
    state: State<'_, Automations>,
) -> AppResult<AutomationStatus> {
    state.with(&app, |inner, file| AutomationStatus {
        github: inner
            .github
            .clone()
            .unwrap_or_else(|| PollStatus::of(PollState::Off)),
        web_call: inner.web_call.clone(),
        tokens: file.web_calls.tokens.keys().cloned().collect(),
    })
}

// The only time the token is seen; a second call replaces it.
#[tauri::command]
pub async fn automation_token_new(
    app: AppHandle,
    state: State<'_, Automations>,
    schedule_id: String,
) -> AppResult<String> {
    if !crate::workspace::projects::is_store_id(&schedule_id) {
        return Err(AppError::msg("Invalid automation id."));
    }
    let token = web_call::new_token();
    let hash = web_call::hash_of(&token);
    state.change(&app, |_, file| {
        file.web_calls.tokens.insert(schedule_id, hash);
    })?;
    let _ = app.emit(STATUS_EVENT, ());
    Ok(token)
}

#[tauri::command]
pub async fn automation_prompt(
    app: AppHandle,
    state: State<'_, Automations>,
    parts: PromptParts,
) -> AppResult<FilledPrompt> {
    state.with(&app, |_, file| {
        let event = match &parts.event_id {
            None => None,
            Some(id) => Some(
                file.events
                    .iter()
                    .find(|event| event.id == *id)
                    .ok_or_else(|| {
                        AppError::msg("The event that started this run is no longer saved")
                    })?,
            ),
        };
        Ok(prompt::filled(&parts, event))
    })?
}

#[tauri::command]
pub async fn automation_rules(
    app: AppHandle,
    state: State<'_, Automations>,
    schedule_id: String,
) -> AppResult<Vec<StandingRule>> {
    state.rules(&app, &schedule_id)
}

// GitHub's own latest match, or made-up values when there is none to be found.
#[tauri::command]
pub async fn automation_test_event(
    app: AppHandle,
    state: State<'_, Automations>,
    schedule_id: String,
    trigger: GithubTrigger,
) -> AppResult<AutomationEvent> {
    let (happening, is_sample) =
        test_happening(trigger.event, &trigger.repos, &trigger.filters, "").await;
    let event = StoredEvent {
        id: uuid::Uuid::new_v4().to_string(),
        schedule_id,
        trigger_id: trigger.id.clone(),
        received_at: now_ms(),
        handled: true,
        sample: is_sample,
        source: EventSource::Github {
            happening: Box::new(happening),
        },
    };
    let view = shown(&event);
    state.change(&app, |_, file| file.push_event(event))?;
    Ok(view)
}

// The newest event a trigger fits, or made-up values with `true` when GitHub has none.
pub async fn test_happening(
    event: GithubEvent,
    repos: &[String],
    filters: &[Filter],
    handle: &str,
) -> (Happening, bool) {
    let found = newest_match(event, repos, filters, handle)
        .await
        .unwrap_or_else(|error| {
            eprintln!("No event to test with: {error}");
            None
        });
    match found {
        Some(happening) => (happening, false),
        None => (sample(event, repos), true),
    }
}

async fn newest_match(
    event: GithubEvent,
    repos: &[String],
    filters: &[Filter],
    handle: &str,
) -> AppResult<Option<Happening>> {
    let login = api::signed_in_login().await?;
    let mut newest: Option<Happening> = None;
    for repo in repos.iter().filter_map(|repo| repo_of(repo).ok()) {
        for endpoint in event.endpoints() {
            let response = api::get(&endpoint.newest_path(&repo), None).await?;
            if !response.is_ok() {
                continue;
            }
            for mut happening in happenings(*endpoint, &repo, handle, &response.json()?) {
                if let Some(number) = happening.number
                    && happening.event == event
                    && filters::needs_pull(filters, &happening)
                {
                    let pull = api::get(&format!("repos/{repo}/pulls/{number}"), None).await?;
                    happening.read_pull(&pull.json()?);
                }
                let fits = filters::matches(event, repos, filters, &happening, Some(&login));
                if fits && newest.as_ref().is_none_or(|known| happening.at > known.at) {
                    newest = Some(happening);
                }
            }
        }
    }
    Ok(newest)
}

fn sample(event: GithubEvent, repos: &[String]) -> Happening {
    let repo = repos
        .iter()
        .find_map(|repo| repo_of(repo).ok())
        .unwrap_or_else(|| "owner/name".to_string());
    Happening::sample(event, &repo, now_ms())
}

#[cfg(test)]
mod tests {
    use super::super::github::events::tests::fixture;
    use super::super::github::filters::FilterField;
    use super::*;

    fn trigger(id: &str, event: GithubEvent, filters: Vec<Filter>) -> GithubTrigger {
        GithubTrigger {
            id: id.into(),
            event,
            repos: vec!["rs/cors".into()],
            filters,
            anchor_at: 0,
        }
    }

    fn watch(id: &str, github: Vec<GithubTrigger>) -> AutomationWatch {
        AutomationWatch {
            id: id.into(),
            github,
            web_call: None,
        }
    }

    #[test]
    fn repositories_are_read_once_for_all_automations() {
        let mut other = trigger("t3", GithubEvent::PullRequestMerged, vec![]);
        other.repos = vec!["RS/Cors".into(), "rs/other".into()];
        let watches = [
            watch(
                "s1",
                vec![
                    trigger("t1", GithubEvent::CiFailed, vec![]),
                    trigger("t2", GithubEvent::PullRequestClosed, vec![]),
                ],
            ),
            watch("s2", vec![other]),
        ];
        assert_eq!(
            watched(&watches),
            vec![
                (
                    "rs/cors".to_string(),
                    vec![Endpoint::ClosedPulls, Endpoint::FailedRuns]
                ),
                ("rs/other".to_string(), vec![Endpoint::ClosedPulls]),
            ]
        );
    }

    #[test]
    fn an_event_starts_each_automation_once_and_only_after_its_trigger_was_set() {
        let pull = happenings(Endpoint::Pulls, "rs/cors", "", &fixture("pulls.json")).remove(0);
        let opened = |id: &str| trigger(id, GithubEvent::PullRequestOpened, vec![]);
        let on_v2 = trigger(
            "t4",
            GithubEvent::PullRequestOpened,
            vec![Filter::is(FilterField::BaseBranch, "v2")],
        );
        let later = GithubTrigger {
            anchor_at: pull.at + 1,
            ..opened("t5")
        };
        let watches = [
            watch("s1", vec![opened("t1"), opened("t2")]),
            watch("s2", vec![on_v2, opened("t3")]),
            watch("s3", vec![later]),
        ];
        assert_eq!(
            matched(&watches, &pull, "narangerelt").collect::<Vec<_>>(),
            vec![("s1", "t1"), ("s2", "t3")]
        );
    }

    #[test]
    fn a_sample_fits_every_event() {
        for event in [
            GithubEvent::CiFailed,
            GithubEvent::CiPassed,
            GithubEvent::PullRequestOpened,
            GithubEvent::PullRequestReady,
            GithubEvent::PullRequestMerged,
            GithubEvent::PullRequestClosed,
            GithubEvent::ReviewRequested,
            GithubEvent::IssueOpened,
            GithubEvent::IssueLabeled,
            GithubEvent::ReleasePublished,
            GithubEvent::Mentioned,
        ] {
            let made = sample(event, &["rs/cors".to_string()]);
            assert_eq!(made.event, event);
            assert_eq!(made.repo, "rs/cors");
            assert!(made.title.is_some());
        }
    }
}
