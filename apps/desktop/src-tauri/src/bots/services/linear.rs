use std::collections::BTreeMap;
use std::sync::{Arc, Mutex, MutexGuard};

use super::super::access;
use super::super::triggers::LinearEvent;
use super::inbox::{Place, ServiceRequest, What};
use super::prompt::{self, MARKER, SHOWN_MAX_CHARS, Told};
use super::{
    Activity, ActivityKind, Admission, AppError, AppResult, Bot, Desk, PollState, PollStatus,
    STARTS_AT_ONCE, Service, Trigger, TriggerWhen, level, live_triggers, now_ms, off, spots_of,
};
use crate::automation::github::events::mentions;
use crate::automation::outside::{clip, field};
use crate::bots::github::{RequestState, role_of};
use crate::connections::linear::events::{self, Event};

// A change can turn up in Linear's lists a little after its own time.
const OVERLAP_MS: i64 = 2 * 60_000;
// Requests to Linear in one look. More of them stretch the time between looks, far below 2,500 in an hour.
const ASKED_PER_LOOK: usize = 25;

fn cursor_of(trigger_id: &str) -> String {
    format!("linear:{trigger_id}")
}

fn is_cursor(name: &str) -> bool {
    name.starts_with("linear:")
}

pub async fn run(desk: Arc<Desk>) {
    let mut bots = desk.moved.subscribe();
    let mut connections = desk.connections.watch();
    loop {
        let wait = look(&desk).await.unwrap_or_else(|error| {
            let mut status = PollStatus::of(PollState::Error);
            status.message = Some(error.to_string());
            status.checked_at = Some(now_ms());
            desk.set_status(Service::Linear, status);
            desk.pace.look_every_ms
        });
        desk.pause(wait, &mut bots, &mut connections).await;
    }
}

struct Watcher<'a> {
    bot: &'a Bot,
    trigger: &'a Trigger,
}

#[derive(PartialEq, Eq, PartialOrd, Ord, Clone)]
pub struct Question {
    teams: Vec<String>,
    // None asks for comments.
    label: Option<String>,
}

// Where to go on with a list that was longer than one look reads. The place to read from moves only after its end.
#[derive(Clone)]
struct Rest {
    change: u64,
    since: i64,
    began: i64,
    after: String,
}

#[derive(Default)]
pub struct Rests(BTreeMap<Question, Rest>);

fn question(when: &TriggerWhen) -> Option<Question> {
    let TriggerWhen::Linear { event, label, .. } = when else {
        return None;
    };
    let mut teams = spots_of(when);
    teams.sort();
    Some(Question {
        teams,
        label: match event {
            LinearEvent::LabelAdded => Some(label.as_ref()?.to_lowercase()),
            LinearEvent::Mentioned => None,
        },
    })
}

fn lock(rests: &Mutex<Rests>) -> AppResult<MutexGuard<'_, Rests>> {
    rests
        .lock()
        .map_err(|_| AppError::msg("What Linear sent is unavailable"))
}

// One look at Linear for every trigger that wants it. Returns how long to wait for the next one.
pub async fn look(desk: &Desk) -> AppResult<i64> {
    let every = desk.pace.look_every_ms;
    let connections = &desk.connections;
    if !connections.is_connected(Service::Linear) {
        // A new connection starts from its own moment, not from the old one's.
        desk.change(|inbox| inbox.keep_cursors(|name| !is_cursor(name)))?;
        desk.set_status(Service::Linear, off());
        return Ok(every);
    }
    let bots = (desk.bots)().await?;
    let known: Vec<String> = bots
        .iter()
        .flat_map(|bot| &bot.triggers)
        .map(|trigger| cursor_of(&trigger.id))
        .collect();
    let ids: Vec<&str> = bots.iter().map(|bot| bot.id.as_str()).collect();
    desk.change(|inbox| {
        inbox.keep_cursors(|name| !is_cursor(name) || known.iter().any(|known| known == name));
        inbox.keep_bots(&ids);
    })?;
    let mut asked: BTreeMap<Question, Vec<Watcher>> = BTreeMap::new();
    for bot in bots.iter().filter(|bot| !bot.paused) {
        for trigger in live_triggers(bot, Service::Linear) {
            if let Some(question) = question(&trigger.when) {
                asked
                    .entry(question)
                    .or_default()
                    .push(Watcher { bot, trigger });
            }
        }
    }
    if asked.is_empty() {
        desk.set_status(Service::Linear, off());
        return Ok(every);
    }
    if !connections.is_usable(Service::Linear) {
        desk.set_status(Service::Linear, PollStatus::of(PollState::SignedOut));
        return Ok(every);
    }
    if let Some(until) = connections.waits_until(Service::Linear) {
        let mut status = PollStatus::of(PollState::RateLimited);
        status.resumes_at = Some(until);
        desk.set_status(Service::Linear, status);
        return Ok((until - now_ms()).max(1_000));
    }
    let change = connections.change(Service::Linear);
    let questions = asked.len();
    let mut starts = STARTS_AT_ONCE;
    let mut is_behind = false;
    lock(&desk.linear_rest)?
        .0
        .retain(|question, rest| rest.change == change && asked.contains_key(question));
    for (question, watchers) in asked {
        let rest = lock(&desk.linear_rest)?.0.get(&question).cloned();
        let began = rest.as_ref().map_or_else(now_ms, |rest| rest.began);
        let mut since = rest.as_ref().map_or(began, |rest| rest.since);
        for watcher in &watchers {
            let cursor = cursor_of(&watcher.trigger.id);
            since = since.min(desk.change(|inbox| inbox.read_from(&cursor, OVERLAP_MS, began))?);
        }
        let after = rest.as_ref().map(|rest| rest.after.as_str());
        let (mut found, next) = match &question.label {
            Some(label) => {
                connections
                    .linear_labeled(&question.teams, label, since, after)
                    .await?
            }
            None => {
                connections
                    .linear_comments(&question.teams, since, after)
                    .await?
            }
        };
        if connections.change(Service::Linear) != change {
            return Ok(1_000);
        }
        found.sort_by_key(|event| event.at);
        let mut has_waiting = false;
        for watcher in &watchers {
            let mut is_capped = false;
            for event in &found {
                is_capped |= !take(desk, watcher, event, &mut starts)?;
            }
            has_waiting |= is_capped;
            if !is_capped && next.is_none() {
                let cursor = cursor_of(&watcher.trigger.id);
                desk.change(|inbox| inbox.read_until(&cursor, began, began))?;
            }
        }
        is_behind |= has_waiting || next.is_some();
        // What waits for its start is read once more, from the same place.
        let after = if has_waiting {
            rest.map(|rest| rest.after)
        } else {
            next
        };
        let mut rests = lock(&desk.linear_rest)?;
        match after {
            Some(after) => {
                let rest = Rest {
                    change,
                    since,
                    began,
                    after,
                };
                rests.0.insert(question, rest);
            }
            None => drop(rests.0.remove(&question)),
        }
    }
    desk.set_behind(Service::Linear, is_behind);
    let mut status = PollStatus::of(PollState::Listening);
    status.checked_at = Some(now_ms());
    desk.set_status(Service::Linear, status);
    Ok(every * questions.div_ceil(ASKED_PER_LOOK).try_into().unwrap_or(1))
}

fn entry(event: &Event, url: &str, kind: ActivityKind) -> Activity {
    Activity {
        at: now_ms(),
        kind,
        login: event
            .by
            .as_ref()
            .and_then(|person| field(Some(&person.name))),
        reference: event.issue.key.clone(),
        url: url.to_string(),
        detail: None,
    }
}

// Returns false when it has to wait for the next look.
fn take(desk: &Desk, watcher: &Watcher, event: &Event, starts: &mut usize) -> AppResult<bool> {
    let Watcher { bot, trigger } = watcher;
    let cursor = cursor_of(&trigger.id);
    let now = now_ms();
    let is_new = desk.look(|inbox| inbox.is_new(&cursor, &event.key, event.at, now))?;
    if !is_new || event.at < trigger.anchor_at {
        return Ok(true);
    }
    let what = match &event.what {
        events::What::Labeled => What::LabelAdded,
        events::What::Commented { id, body, .. } => {
            let is_own = body.contains(MARKER) || desk.look(|inbox| inbox.is_own_reply(id))?;
            if is_own || !mentions(body, &bot.handle) {
                return Ok(true);
            }
            What::Mentioned
        }
    };
    let url = event.issue.url.as_str();
    let ignore = |kind| {
        let entry = entry(event, url, kind);
        desk.drop_event(&cursor, &event.key, event.at, Some((&bot.id, entry)))
            .map(|()| true)
    };
    let Some(person) = &event.by else {
        return ignore(ActivityKind::NobodyNamed);
    };
    let admission = if person.is_me {
        Some(Admission::OwnerAccount)
    } else {
        access::admit_person(
            &bot.people,
            bot.access_others_max,
            Service::Linear,
            &person.id,
        )
    };
    let Some(admission) = admission else {
        return ignore(ActivityKind::Dropped);
    };
    if matches!(
        &event.what,
        events::What::Commented {
            is_edited: true,
            ..
        }
    ) {
        return ignore(ActivityKind::Edited);
    }
    if desk.look(|inbox| inbox.is_working_on(&trigger.id, &event.issue.id))? {
        return ignore(ActivityKind::AlreadyWorking);
    }
    if *starts == 0 {
        return Ok(false);
    }
    let request = request_of(bot, trigger, event, &admission, what, now);
    if desk.start(&cursor, &event.key, event.at, request, trigger)? {
        *starts -= 1;
    }
    Ok(true)
}

fn description_of(issue: &events::Issue) -> String {
    let text = issue.description.as_deref().unwrap_or_default().trim();
    match &issue.author {
        Some(author) if !text.is_empty() => format!("(written by {author})\n{text}"),
        _ => text.to_string(),
    }
}

fn request_of(
    bot: &Bot,
    trigger: &Trigger,
    event: &Event,
    admission: &Admission,
    what: What,
    now: i64,
) -> ServiceRequest {
    let person = event.by.as_ref();
    let name = person
        .and_then(|person| field(Some(&person.name)))
        .unwrap_or_else(|| "someone".into());
    let issue = &event.issue;
    let access = level(bot, trigger, admission, what);
    let label = match &trigger.when {
        TriggerWhen::Linear { label, .. } => field(label.as_deref()).unwrap_or_default(),
        _ => String::new(),
    };
    let mut parts = vec![
        ("Title", issue.title.clone()),
        ("Description", description_of(issue)),
    ];
    let (did, comment, root) = match &event.what {
        events::What::Labeled => (format!("added the label \"{label}\" to"), None, None),
        events::What::Commented { body, root, .. } => {
            parts.insert(0, ("Comment", body.clone()));
            ("mentioned you on".to_string(), Some(body), Some(root))
        }
    };
    let told = Told {
        service: Service::Linear,
        what: format!("{name} {did} {}", issue.key),
        url: &issue.url,
        reference: &issue.key,
        requester: &name,
        parts,
        variables: vec![
            ("issue.key", issue.key.clone()),
            ("issue.url", issue.url.clone()),
            ("url", issue.url.clone()),
            ("author", name.clone()),
            ("label", label),
        ],
    };
    let shown = |text: &str| clip(text.trim(), SHOWN_MAX_CHARS);
    ServiceRequest {
        source: Service::Linear,
        id: uuid::Uuid::new_v4().to_string(),
        bot_id: bot.id.clone(),
        trigger_id: trigger.id.clone(),
        event: what,
        person_id: person.map(|person| person.id.clone()).unwrap_or_default(),
        asker: role_of(Some(admission)).unwrap_or(crate::bots::github::AskerRole::Asker),
        access,
        about: issue.key.clone(),
        reference: issue.key.clone(),
        url: issue.url.clone(),
        text: comment.map(|text| shown(text)),
        title: Some(shown(&issue.title)),
        prompt: prompt::prompt(trigger, &told, admission, access, &bot.name),
        reply: true,
        received_at: now,
        state: RequestState::Queued,
        place: Place::Linear {
            issue: issue.id.clone(),
            root: root.cloned(),
            reply: uuid::Uuid::new_v4().to_string(),
        },
        owed: None,
        requester: Some(name),
    }
}
