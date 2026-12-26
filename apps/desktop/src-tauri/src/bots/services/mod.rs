mod inbox;
mod linear;
mod prompt;
mod slack;
#[cfg(test)]
mod tests;

use std::collections::{BTreeSet, HashMap};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;

use futures_util::future::BoxFuture;
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::sync::watch;

use super::access::{self, Admission};
use super::github::{Activity, ActivityKind};
use super::store::Bot;
use super::triggers::{Trigger, TriggerWhen};
use super::work::text_has_secret;
use crate::agents::Access;
use crate::automation::github::{PollState, PollStatus};
use crate::connections::{Connections, Failure, Service, told};
use crate::error::{AppError, AppResult, blocking};
use crate::memory::Memory;
pub use inbox::ServiceRequest;
use inbox::{Inbox, Owed, Place, What};

const REQUESTS_EVENT: &str = "bot-requests";
const STATUS_EVENT: &str = "bots-github-changed";
// How many runs one look may start. After a day of sleep the others follow with the next looks, a minute apart.
const STARTS_AT_ONCE: usize = 5;
const PAUSE_STEP: Duration = Duration::from_secs(5);
const ANSWER_WAIT_MAX_MS: i64 = 10 * 60_000;
const ANSWER_TRIED_MS: i64 = 24 * 60 * 60_000;

fn now_ms() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

#[derive(Debug, PartialEq, Eq, Clone, Copy)]
enum News {
    Requests,
    Status,
}

type Bots = Box<dyn Fn() -> BoxFuture<'static, AppResult<Vec<Bot>>> + Send + Sync>;

struct Pace {
    look_every_ms: i64,
    // The first wait before a lost connection is tried again.
    retry_ms: i64,
}

impl Default for Pace {
    fn default() -> Self {
        Self {
            look_every_ms: 60_000,
            retry_ms: 2_000,
        }
    }
}

// What was said and is not read yet.
#[derive(Default, Clone, PartialEq)]
struct Gaps {
    // Services with more to read than one look takes.
    behind: BTreeSet<&'static str>,
    // Slack channels the app is no longer in.
    left: BTreeSet<String>,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ServiceStatus {
    #[serde(flatten)]
    status: PollStatus,
    is_behind: bool,
    left_channels: Vec<String>,
}

// What became of a bot's answer.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Sent {
    // Nobody waits for this one, or it was answered before.
    Nothing,
    Posted,
    // Something in it looked like a password or key, so the person got a note instead.
    Withheld,
    Later { reason: String },
    // Slack may have it or not, and asking twice could post it twice.
    Unsure { reason: String },
    Failed { reason: String },
}

struct Desk {
    connections: Connections,
    bots: Bots,
    tell: Box<dyn Fn(News) + Send + Sync>,
    path: PathBuf,
    inbox: Mutex<Inbox>,
    statuses: Mutex<HashMap<Service, PollStatus>>,
    gaps: Mutex<Gaps>,
    linear_rest: Mutex<linear::Rests>,
    // One answer at a time, so two tries for the same one cannot both be on their way.
    posting: tokio::sync::Mutex<()>,
    // Goes up when a bot or a trigger was changed.
    moved: watch::Sender<u64>,
    home: Option<String>,
    pace: Pace,
}

impl Desk {
    // Nothing counts before it is in the file: a crash after this neither loses a request nor starts it twice.
    fn change<T>(&self, task: impl FnOnce(&mut Inbox) -> T) -> AppResult<T> {
        let mut inbox = self
            .inbox
            .lock()
            .map_err(|_| AppError::msg("What Linear and Slack sent is unavailable"))?;
        let mut next = inbox.clone();
        let result = task(&mut next);
        if next != *inbox {
            next.save(&self.path)?;
            *inbox = next;
        }
        Ok(result)
    }

    fn look<T>(&self, task: impl FnOnce(&Inbox) -> T) -> AppResult<T> {
        let inbox = self
            .inbox
            .lock()
            .map_err(|_| AppError::msg("What Linear and Slack sent is unavailable"))?;
        Ok(task(&inbox))
    }

    fn set_status(&self, service: Service, status: PollStatus) {
        let is_new = self.statuses.lock().is_ok_and(|mut statuses| {
            statuses.insert(service, status.clone()).as_ref() != Some(&status)
        });
        if is_new {
            (self.tell)(News::Status);
        }
    }

    // Waits on the wall clock, so a computer that slept does not wait again. Ends early when something was changed.
    async fn pause(
        &self,
        wait_ms: i64,
        bots: &mut watch::Receiver<u64>,
        connections: &mut watch::Receiver<u64>,
    ) {
        let until = now_ms() + wait_ms;
        loop {
            let left = until - now_ms();
            if left <= 0 {
                return;
            }
            let step = Duration::from_millis(left.unsigned_abs()).min(PAUSE_STEP);
            tokio::select! {
                () = tokio::time::sleep(step) => {}
                _ = bots.changed() => return,
                _ = connections.changed() => return,
            }
        }
    }

    // The one place that starts anything. The caller has checked who asked.
    fn start(
        &self,
        cursor: &str,
        key: &str,
        at: i64,
        request: ServiceRequest,
        trigger: &Trigger,
    ) -> AppResult<bool> {
        let now = now_ms();
        let is_started = self.change(|inbox| {
            if inbox.is_seen(cursor, key) {
                return false;
            }
            inbox.mark(cursor, key, at, now);
            let fired = request.entry(ActivityKind::TriggerFired, Some(trigger.name.clone()), now);
            inbox.log(&request.bot_id, fired);
            inbox.push(request);
            true
        })?;
        if is_started {
            (self.tell)(News::Requests);
            (self.tell)(News::Status);
        }
        Ok(is_started)
    }

    // Only that something came, from whom and where. Never what it said.
    fn drop_event(
        &self,
        cursor: &str,
        key: &str,
        at: i64,
        dropped: Option<(&str, Activity)>,
    ) -> AppResult<()> {
        let now = now_ms();
        let has_entry = dropped.is_some();
        self.change(|inbox| {
            if inbox.is_seen(cursor, key) {
                return;
            }
            inbox.mark(cursor, key, at, now);
            if let Some((bot_id, entry)) = dropped {
                inbox.log(bot_id, entry);
            }
        })?;
        if has_entry {
            (self.tell)(News::Status);
        }
        Ok(())
    }

    fn change_gaps(&self, task: impl FnOnce(&mut Gaps)) {
        let is_new = self.gaps.lock().is_ok_and(|mut gaps| {
            let before = gaps.clone();
            task(&mut gaps);
            *gaps != before
        });
        if is_new {
            (self.tell)(News::Status);
        }
    }

    fn set_behind(&self, service: Service, is_behind: bool) {
        self.change_gaps(|gaps| {
            if is_behind {
                gaps.behind.insert(service.name());
            } else {
                gaps.behind.remove(service.name());
            }
        });
    }

    async fn post(
        &self,
        request: &ServiceRequest,
        bot: &Bot,
        owed: &Owed,
        is_first: bool,
    ) -> Result<Option<String>, Failure> {
        let words = owed.text.as_deref().unwrap_or(prompt::FAILED);
        let words = prompt::without_home(words, self.home.as_deref());
        let answer = prompt::Answer {
            words: &words,
            note: owed.note.as_deref(),
        };
        match &request.place {
            Place::Linear { issue, root, reply } => {
                let other = |error: AppError| Failure::Other(error.to_string());
                // An earlier try may have worked and only its answer got lost.
                if !is_first
                    && let Some(url) = self.connections.linear_posted(reply).await.map_err(other)?
                {
                    return Ok(Some(url));
                }
                let body = prompt::linear_body(&answer, &bot.name, request.requester.as_deref());
                self.connections
                    .linear_comment(reply, issue, root.as_deref(), &body)
                    .await
                    .map_err(other)
            }
            Place::Slack { channel, thread } => {
                let body = prompt::slack_answer(&answer, &bot.name, &bot.handle);
                self.connections
                    .slack_post(channel, thread, &body)
                    .await
                    .map(|_| Some(request.url.clone()))
            }
        }
    }

    fn next_try(&self, service: Service, tries: u32) -> i64 {
        let wait = self
            .pace
            .look_every_ms
            .saturating_mul(1 << tries.min(10))
            .min(ANSWER_WAIT_MAX_MS);
        let allowed = self.connections.waits_until(service).unwrap_or(0) + 200;
        (now_ms() + wait).max(allowed)
    }

    // One try. The answer stays owed until it is known what became of it.
    async fn deliver(&self, id: &str) -> AppResult<Sent> {
        let _posting = self.posting.lock().await;
        let bots = (self.bots)().await?;
        let Some((request, owed)) = self.look(|inbox| inbox.owed(id))? else {
            return Ok(Sent::Nothing);
        };
        let Some(bot) = bots.iter().find(|bot| bot.id == request.bot_id) else {
            self.change(|inbox| inbox.set_owed(id, None))?;
            return Ok(Sent::Nothing);
        };
        let is_slack = matches!(request.place, Place::Slack { .. });
        let posted = if is_slack && owed.is_going {
            Err(Failure::Unsure(
                "Mood Code was closed while it posted this".into(),
            ))
        } else {
            let going = Owed {
                is_going: true,
                ..owed.clone()
            };
            self.change(|inbox| inbox.set_owed(id, Some(going)))?;
            let is_first = owed.tries == 0 && !owed.is_going;
            self.post(&request, bot, &owed, is_first).await
        };
        let now = now_ms();
        let is_over = now - owed.since > ANSWER_TRIED_MS;
        let (sent, entry) = match posted {
            Ok(url) if owed.text.is_some() => (Sent::Posted, Some((ActivityKind::Answered, url))),
            Ok(_) => (Sent::Posted, Some((ActivityKind::NotAnswered, None))),
            Err(failure) => {
                let is_unsure = is_slack && matches!(failure, Failure::Unsure(_));
                let reason = told(request.source, failure, now).to_string();
                let entry = Some((ActivityKind::ReplyFailed, Some(reason.clone())));
                match (is_unsure, is_over) {
                    (true, _) => (Sent::Unsure { reason }, entry),
                    (false, true) => (Sent::Failed { reason }, entry),
                    (false, false) => (Sent::Later { reason }, entry.filter(|_| owed.tries == 0)),
                }
            }
        };
        let left = matches!(sent, Sent::Later { .. }).then(|| Owed {
            is_going: false,
            tries: owed.tries + 1,
            next_at: self.next_try(request.source, owed.tries),
            ..owed
        });
        self.change(|inbox| {
            inbox.set_owed(id, left);
            if let Some((kind, detail)) = entry {
                inbox.log(&request.bot_id, request.entry(kind, detail, now));
            }
        })?;
        (self.tell)(News::Status);
        Ok(sent)
    }

    // `text` is the bot's answer, or None when its run failed, was stopped or never started.
    async fn answer(
        &self,
        id: &str,
        text: Option<String>,
        note: Option<String>,
    ) -> AppResult<Sent> {
        let note = note.filter(|note| !note.trim().is_empty() && !text_has_secret(note));
        let text = text.filter(|text| !text.trim().is_empty());
        let is_withheld = text.as_deref().is_some_and(text_has_secret);
        let said = if is_withheld {
            Some(prompt::WITHHELD.to_string())
        } else {
            text
        };
        if !self.change(|inbox| inbox.claim(id, said, note, now_ms()))? {
            return Ok(Sent::Nothing);
        }
        let sent = self.deliver(id).await.unwrap_or_else(|error| Sent::Later {
            reason: error.to_string(),
        });
        Ok(match sent {
            Sent::Posted if is_withheld => Sent::Withheld,
            sent => sent,
        })
    }

    fn status(&self) -> AppResult<HashMap<Service, ServiceStatus>> {
        let unavailable = || AppError::msg("Linear and Slack are unavailable");
        let statuses = self.statuses.lock().map_err(|_| unavailable())?.clone();
        let gaps = self.gaps.lock().map_err(|_| unavailable())?.clone();
        Ok(statuses
            .into_iter()
            .map(|(service, status)| {
                let is_slack = service == Service::Slack;
                let status = ServiceStatus {
                    status,
                    is_behind: gaps.behind.contains(service.name()),
                    left_channels: gaps.left.iter().filter(|_| is_slack).cloned().collect(),
                };
                (service, status)
            })
            .collect())
    }
}

// Answers that did not get through are tried again, also after a restart.
async fn keep_answering(desk: Arc<Desk>) {
    let mut bots = desk.moved.subscribe();
    let mut connections = desk.connections.watch();
    loop {
        let due = desk.look(|inbox| inbox.due(now_ms())).unwrap_or_default();
        for id in due {
            if let Err(error) = desk.deliver(&id).await {
                eprintln!("An answer could not be posted: {error}");
            }
        }
        desk.pause(desk.pace.look_every_ms, &mut bots, &mut connections)
            .await;
    }
}

fn live_triggers(bot: &Bot, service: Service) -> impl Iterator<Item = &Trigger> {
    bot.triggers
        .iter()
        .filter(move |trigger| trigger.is_live() && trigger.when.service() == Some(service))
}

// The lowest of what the person may, what the trigger may and what the bot allows for others. Whoever wrote with the
// owner's account may have been an agent, so that gets no more than Supervised.
fn level(bot: &Bot, trigger: &Trigger, admission: &Admission, what: What) -> Access {
    let most = access::lower(trigger.access, bot.access_others_max);
    match (admission, what) {
        (Admission::OwnerAccount | Admission::OwnEvent, What::LabelAdded) => most,
        _ => access::lower(most, admission.access()),
    }
}

#[derive(Default)]
pub struct BotServices(OnceLock<Arc<Desk>>);

pub fn start(app: &AppHandle, data_dir: &Path) {
    app.state::<BotServices>().start(app, data_dir);
}

impl BotServices {
    fn start(&self, app: &AppHandle, data_dir: &Path) {
        let connections = app.state::<Connections>().inner().clone();
        let path = data_dir.join(inbox::FILE);
        let of_app = app.clone();
        let told = app.clone();
        let desk = Arc::new(Desk {
            connections,
            bots: Box::new(move || {
                let app = of_app.clone();
                Box::pin(async move {
                    let store = super::open_store(&app, &app.state::<Memory>())?;
                    blocking(move || store.list()).await
                })
            }),
            tell: Box::new(move |news| {
                let event = match news {
                    News::Requests => REQUESTS_EVENT,
                    News::Status => STATUS_EVENT,
                };
                let _ = told.emit(event, ());
            }),
            inbox: Mutex::new(Inbox::load(&path)),
            path,
            statuses: Mutex::default(),
            gaps: Mutex::default(),
            linear_rest: Mutex::default(),
            posting: tokio::sync::Mutex::default(),
            moved: watch::Sender::new(0),
            home: app
                .path()
                .home_dir()
                .ok()
                .map(|home| home.to_string_lossy().into_owned()),
            pace: Pace::default(),
        });
        if self.0.set(desk.clone()).is_ok() {
            tauri::async_runtime::spawn(linear::run(desk.clone()));
            tauri::async_runtime::spawn(slack::run(desk.clone()));
            tauri::async_runtime::spawn(keep_answering(desk));
        }
    }

    fn desk(&self) -> AppResult<&Arc<Desk>> {
        self.0
            .get()
            .ok_or_else(|| AppError::msg("Linear and Slack are not ready yet"))
    }

    pub fn look_soon(&self) {
        if let Some(desk) = self.0.get() {
            desk.moved.send_modify(|count| *count += 1);
        }
    }

    pub fn activity(&self, bot_id: &str) -> Vec<Activity> {
        self.0
            .get()
            .and_then(|desk| desk.look(|inbox| inbox.activity(bot_id)).ok())
            .unwrap_or_default()
    }
}

#[tauri::command]
pub async fn bots_service_status(
    services: State<'_, BotServices>,
) -> AppResult<HashMap<Service, ServiceStatus>> {
    services.desk()?.status()
}

#[tauri::command]
pub async fn bots_service_requests(
    services: State<'_, BotServices>,
) -> AppResult<Vec<ServiceRequest>> {
    services.desk()?.look(Inbox::queued)
}

#[tauri::command]
pub async fn bots_service_requests_done(
    services: State<'_, BotServices>,
    ids: Vec<String>,
) -> AppResult<()> {
    services.desk()?.change(|inbox| inbox.delivered(&ids))
}

// The requests the page still holds after it started.
#[tauri::command]
pub async fn bots_service_requests_known(
    services: State<'_, BotServices>,
    ids: Vec<String>,
) -> AppResult<()> {
    let desk = services.desk()?.clone();
    let lost = desk.look(|inbox| inbox.unknown(&ids))?;
    // Nobody works on these any more. The people still get their one answer, and their issues are free again.
    tauri::async_runtime::spawn(async move {
        for id in lost {
            if let Err(error) = desk.answer(&id, None, None).await {
                eprintln!("A request without a run could not be answered: {error}");
            }
        }
    });
    Ok(())
}

#[tauri::command]
pub async fn bots_service_reply(
    services: State<'_, BotServices>,
    request_id: String,
    text: Option<String>,
    note: Option<String>,
) -> AppResult<Sent> {
    services.desk()?.answer(&request_id, text, note).await
}

fn off() -> PollStatus {
    PollStatus::of(PollState::Off)
}

fn spots_of(when: &TriggerWhen) -> Vec<String> {
    let spots = match when {
        TriggerWhen::Linear { teams, .. } => teams,
        TriggerWhen::Slack { channels } => channels,
        _ => return Vec::new(),
    };
    spots.iter().map(|spot| spot.id.clone()).collect()
}
