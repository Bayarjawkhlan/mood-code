use std::sync::{Arc, Mutex};
use std::time::Duration;

use futures_util::future::BoxFuture;
use serde::Serialize;
use tauri::{AppHandle, Manager};
use tokio::sync::Notify;

use super::api::{self, GhResponse, Verdict};
use super::cursor::RepoCursor;
use super::events::{Endpoint, Happening, happenings, newest_update};
use super::own;
use crate::error::{AppError, AppResult};

const POLL_MS: i64 = 60_000;
// Monotonic sleeps stop while the Mac sleeps, so the loop re-reads the wall clock at least this often.
const GUARD_TICK_MS: i64 = 30_000;
const LOGIN_TTL_MS: i64 = 30 * 60_000;

#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum PollState {
    Off,
    Paused,
    Listening,
    SignedOut,
    RateLimited,
    Error,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PollStatus {
    pub state: PollState,
    // The `gh` account that reads, and that replies post as.
    pub login: Option<String>,
    pub checked_at: Option<i64>,
    pub resumes_at: Option<i64>,
    pub message: Option<String>,
}

impl PollStatus {
    pub fn of(state: PollState) -> Self {
        Self {
            state,
            login: None,
            checked_at: None,
            resumes_at: None,
            message: None,
        }
    }
}

#[derive(Clone, Debug)]
pub struct Watch {
    // Whose cursors and events these are: a bot, or all automations together.
    pub id: String,
    // Mentions of this name count as events; empty when none do.
    pub handle: String,
    pub repos: Vec<(String, Vec<Endpoint>)>,
}

// What one read of one list found, for the source to save in the same step as the cursor that says it was read.
pub struct Found {
    pub endpoint: Endpoint,
    pub fresh: Vec<Happening>,
    pub newest: Option<String>,
    pub etag: Option<String>,
    pub now: i64,
}

impl Found {
    pub fn advance(&self, cursor: &mut RepoCursor) {
        for happening in &self.fresh {
            cursor.mark(&happening.key, happening.at);
        }
        cursor.advance(self.endpoint.key(), self.newest.clone(), self.etag.clone());
    }
}

// Something that reacts to GitHub: bots and automations each are one. All of them share this loop, its rate limit and
// its account.
pub trait Source: Send + Sync {
    fn watches<'a>(&'a self, app: &'a AppHandle) -> BoxFuture<'a, AppResult<Vec<Watch>>>;

    fn cursor(&self, app: &AppHandle, watch: &str, repo: &str, now: i64) -> AppResult<RepoCursor>;

    // Whether a filter needs the pull request's branches, which costs one more call.
    fn needs_pull(&self, _app: &AppHandle, _happening: &Happening) -> bool {
        false
    }

    fn found(
        &self,
        app: &AppHandle,
        watch: &str,
        repo: &str,
        login: &str,
        found: Found,
    ) -> AppResult<()>;

    // Called after every pass, also one that read nothing, to save and to tell the page.
    fn settled(&self, app: &AppHandle, status: &PollStatus) -> AppResult<()>;
}

#[derive(Default)]
struct Limits {
    login: Option<(String, i64)>,
    // Unix ms; GitHub's limits are per account, so a limit pauses every source.
    paused_until: Option<i64>,
    limited_in_a_row: u32,
    failed_in_a_row: u32,
}

#[derive(Default)]
pub struct GithubPoller {
    limits: Mutex<Limits>,
    wake: Notify,
}

impl GithubPoller {
    fn with<T>(&self, task: impl FnOnce(&mut Limits) -> T) -> AppResult<T> {
        let mut limits = self
            .limits
            .lock()
            .map_err(|_| AppError::msg("The GitHub poller is unavailable"))?;
        Ok(task(&mut limits))
    }

    pub fn poll_soon(&self) {
        self.wake.notify_one();
    }

    async fn login(&self, now: i64) -> AppResult<String> {
        let cached = self.with(|limits| {
            limits
                .login
                .clone()
                .filter(|(_, at)| now - at < LOGIN_TTL_MS)
                .map(|(login, _)| login)
        })?;
        if let Some(login) = cached {
            return Ok(login);
        }
        let login = api::signed_in_login().await?;
        self.with(|limits| limits.login = Some((login.clone(), now)))?;
        Ok(login)
    }
}

fn now_ms() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

pub fn start(app: &AppHandle, sources: Vec<Arc<dyn Source>>) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move { run_loop(app, sources).await });
}

async fn run_loop(app: AppHandle, sources: Vec<Arc<dyn Source>>) {
    let poller = app.state::<GithubPoller>();
    let mut next_at = 0;
    loop {
        if now_ms() >= next_at {
            let wait = tick(&app, &poller, &sources).await.unwrap_or_else(|error| {
                eprintln!("GitHub could not be polled: {error}");
                POLL_MS
            });
            next_at = now_ms() + wait;
        }
        let left = (next_at - now_ms()).clamp(1_000, GUARD_TICK_MS);
        tokio::select! {
            () = tokio::time::sleep(Duration::from_millis(left.unsigned_abs())) => {}
            () = poller.wake.notified() => next_at = 0,
        }
    }
}

fn settle(app: &AppHandle, sources: &[Arc<dyn Source>], status: &PollStatus) {
    for source in sources {
        if let Err(error) = source.settled(app, status) {
            eprintln!("What GitHub sent could not be saved: {error}");
        }
    }
}

// One pass over everything watched. Returns how long to wait before the next pass.
async fn tick(
    app: &AppHandle,
    poller: &GithubPoller,
    sources: &[Arc<dyn Source>],
) -> AppResult<i64> {
    let now = now_ms();
    let mut watched: Vec<(Arc<dyn Source>, Vec<Watch>)> = Vec::new();
    for source in sources {
        let watches = source.watches(app).await.unwrap_or_else(|error| {
            eprintln!("A list of what to watch on GitHub could not be read: {error}");
            Vec::new()
        });
        watched.push((Arc::clone(source), watches));
    }
    if watched.iter().all(|(_, watches)| watches.is_empty()) {
        settle(app, sources, &PollStatus::of(PollState::Off));
        return Ok(POLL_MS);
    }
    let paused_until = poller.with(|limits| limits.paused_until.filter(|until| *until > now))?;
    if let Some(until) = paused_until {
        let mut status = PollStatus::of(PollState::RateLimited);
        status.resumes_at = Some(until);
        settle(app, sources, &status);
        return Ok((until - now).max(1_000));
    }
    let login = match poller.login(now).await {
        Ok(login) => login,
        Err(error) => {
            let mut status = PollStatus::of(PollState::SignedOut);
            status.message = Some(error.to_string());
            settle(app, sources, &status);
            return Ok(POLL_MS);
        }
    };
    let mut outcome = Outcome::default();
    'all: for (source, watches) in &watched {
        for watch in watches {
            for (repo, endpoints) in &watch.repos {
                let reader = Reader {
                    app,
                    poller,
                    source: source.as_ref(),
                    watch,
                    repo,
                    login: &login,
                };
                match reader.read(endpoints, &mut outcome).await? {
                    Step::Next => {}
                    Step::Stop => break 'all,
                }
            }
        }
    }
    let mut status = PollStatus::of(if outcome.limited_until.is_some() {
        PollState::RateLimited
    } else if outcome.errors.is_empty() {
        PollState::Listening
    } else {
        PollState::Error
    });
    status.login = Some(login);
    status.checked_at = Some(now_ms());
    status.resumes_at = outcome.limited_until;
    status.message = (!outcome.errors.is_empty()).then(|| outcome.errors.join("\n"));
    let wait = poller.with(|limits| {
        if let Some(until) = outcome.limited_until {
            limits.paused_until = Some(until);
            limits.limited_in_a_row += 1;
        } else {
            limits.limited_in_a_row = 0;
        }
        if outcome.unreachable {
            limits.failed_in_a_row += 1;
        } else {
            limits.failed_in_a_row = 0;
        }
        match (outcome.limited_until, limits.failed_in_a_row) {
            (Some(until), _) => until - now_ms(),
            (None, 0) => POLL_MS,
            (None, failures) => api::retry_after(failures - 1) * 1000,
        }
    })?;
    settle(app, sources, &status);
    Ok(wait.max(1_000))
}

#[derive(Default)]
struct Outcome {
    limited_until: Option<i64>,
    errors: Vec<String>,
    // gh could not reach GitHub at all, which backs the next pass off.
    unreachable: bool,
}

#[derive(PartialEq, Eq)]
enum Step {
    Next,
    Stop,
}

fn fresh(
    cursor: &RepoCursor,
    found: Vec<Happening>,
    now: i64,
    is_from_a_bot: impl Fn(&Happening) -> AppResult<bool>,
) -> AppResult<Vec<Happening>> {
    let mut fresh: Vec<Happening> = Vec::new();
    for happening in found {
        if cursor.is_new(&happening.key, happening.at, now)
            && !fresh.iter().any(|known| known.key == happening.key)
            && !is_from_a_bot(&happening)?
        {
            fresh.push(happening);
        }
    }
    Ok(fresh)
}

struct Reader<'a> {
    app: &'a AppHandle,
    poller: &'a GithubPoller,
    source: &'a dyn Source,
    watch: &'a Watch,
    repo: &'a str,
    login: &'a str,
}

impl Reader<'_> {
    async fn read(&self, endpoints: &[Endpoint], outcome: &mut Outcome) -> AppResult<Step> {
        for endpoint in endpoints {
            let now = now_ms();
            let cursor = self
                .source
                .cursor(self.app, &self.watch.id, self.repo, now)?;
            let path = endpoint.path(self.repo, &cursor.since(endpoint.key(), now));
            let etag = cursor.etag(endpoint.key());
            let response = match self.get(&path, etag, outcome).await? {
                Ok(response) => response,
                Err(step) => return Ok(step),
            };
            if response.not_modified() {
                continue;
            }
            let json = response.json()?;
            let found = happenings(*endpoint, self.repo, &self.watch.handle, &json);
            let mut fresh = fresh(&cursor, found, now, |found| own::caused(self.app, found))?;
            for happening in &mut fresh {
                if let Some(number) = happening.number
                    && self.source.needs_pull(self.app, happening)
                {
                    let path = format!("repos/{}/pulls/{number}", self.repo);
                    // Nothing is marked as seen yet, so a stop here reads the same events again next time.
                    match self.get(&path, None, outcome).await? {
                        Ok(response) => happening.read_pull(&response.json()?),
                        Err(Step::Stop) => return Ok(Step::Stop),
                        Err(Step::Next) => {}
                    }
                }
            }
            let found = Found {
                endpoint: *endpoint,
                fresh,
                newest: endpoint
                    .uses_since()
                    .then(|| newest_update(&json))
                    .flatten(),
                etag: response.header("etag").map(str::to_string),
                now,
            };
            self.source
                .found(self.app, &self.watch.id, self.repo, self.login, found)?;
        }
        Ok(Step::Next)
    }

    async fn get(
        &self,
        path: &str,
        etag: Option<&str>,
        outcome: &mut Outcome,
    ) -> AppResult<Result<GhResponse, Step>> {
        let repo = self.repo;
        let response = match api::get(path, etag).await {
            Ok(response) => response,
            Err(error) => {
                outcome.errors.push(format!("{repo}: {error}"));
                outcome.unreachable = true;
                return Ok(Err(Step::Stop));
            }
        };
        let limited_in_a_row = self.poller.with(|limits| limits.limited_in_a_row)?;
        match api::verdict(&response, now_ms() / 1000, limited_in_a_row) {
            Verdict::RateLimited { until } => {
                outcome.limited_until = Some(until * 1000);
                Ok(Err(Step::Stop))
            }
            Verdict::Failed => {
                if response.status == 401 {
                    self.poller.with(|limits| limits.login = None)?;
                }
                outcome
                    .errors
                    .push(format!("{repo}: {}", response.message()));
                Ok(Err(Step::Next))
            }
            Verdict::Go => Ok(Ok(response)),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::automation::github::events::GithubEvent;

    #[test]
    fn what_a_bot_caused_never_reaches_a_trigger() {
        let mut found = Vec::new();
        for (key, number) in [("po:1", 7), ("po:2", 8), ("po:2", 8)] {
            let mut happening =
                Happening::sample(GithubEvent::PullRequestOpened, "rs/cors", now_ms());
            happening.key = key.into();
            happening.number = Some(number);
            found.push(happening);
        }
        let left = fresh(&RepoCursor::default(), found, now_ms(), |happening| {
            Ok(happening.number == Some(7))
        });
        let keys: Vec<String> = left.unwrap().into_iter().map(|left| left.key).collect();
        assert_eq!(keys, ["po:2"]);
    }
}
