use std::collections::{BTreeSet, HashMap, HashSet, VecDeque};
use std::sync::{Arc, LazyLock};
use std::time::Duration;

use regex::Regex;
use serde::Deserialize;
use serde_json::Value;
use tokio::sync::mpsc::{UnboundedReceiver, UnboundedSender, unbounded_channel};
use tokio::time::Instant;

use super::super::access;
use super::inbox::{Place, ServiceRequest, What};
use super::prompt::{self, SHOWN_MAX_CHARS, Told};
use super::{
    Activity, ActivityKind, AppResult, Bot, Desk, PollState, PollStatus, STARTS_AT_ONCE, Service,
    Trigger, TriggerWhen, level, live_triggers, now_ms, spots_of,
};
use crate::automation::outside::{clip, field};
use crate::bots::github::{AskerRole, RequestState};
use crate::connections::slack::socket::{self, Ended, Heard};
use crate::connections::slack::{Listed, Me, is_stamp, is_user};
use crate::connections::{Failure, told};

const CURSOR: &str = "slack";
// Slack can hand a message over a little after its own time.
const OVERLAP_MS: i64 = 5 * 60_000;
const RETRY_MAX_MS: i64 = 5 * 60_000;
// A connection that ends sooner was not a real one, so the next one waits longer.
const LIVED_MS: i64 = 60_000;
const DISABLED_WAIT_MS: i64 = 10 * 60_000;
const THREAD_SHOWN: usize = 20;
const THREADS_KNOWN_MS: i64 = 7 * 24 * 60 * 60 * 1000;
// Slack answers such a question about 50 times a minute.
const PAGES_AT_ONCE: usize = 40;
const NAMES_KEPT: usize = 1_000;

enum Job {
    Event(Arc<Me>, Value),
    CatchUp(Arc<Me>),
    // Everything Slack said before this moment is ahead of this in the queue.
    Alive(i64),
}

pub async fn run(desk: Arc<Desk>) {
    let (queue, jobs) = unbounded_channel();
    tokio::join!(work(&desk, jobs), keep_connected(&desk, &queue));
}

async fn wants(desk: &Desk) -> bool {
    let bots = (desk.bots)().await.unwrap_or_else(|error| {
        eprintln!("The bots could not be read for Slack: {error}");
        Vec::new()
    });
    bots.iter()
        .any(|bot| !bot.paused && live_triggers(bot, Service::Slack).next().is_some())
}

fn random() -> f64 {
    let bits = u32::try_from(uuid::Uuid::new_v4().as_u128() >> 96).unwrap_or_default();
    f64::from(bits) / f64::from(u32::MAX)
}

// Doubles with each failure in a row, and is spread, so that many computers do not come back at the same moment.
fn retry_in(first_ms: i64, failures: u32, random: f64) -> i64 {
    let doubled = first_ms
        .saturating_mul(1 << failures.min(20))
        .min(RETRY_MAX_MS);
    #[allow(clippy::cast_possible_truncation, clippy::cast_precision_loss)]
    let spread = (doubled as f64 * (0.5 + random / 2.0)) as i64;
    spread
}

async fn keep_connected(desk: &Desk, queue: &UnboundedSender<Job>) {
    let mut bots = desk.moved.subscribe();
    let mut connections = desk.connections.watch();
    let mut failures: u32 = 0;
    loop {
        bots.mark_unchanged();
        connections.mark_unchanged();
        let is_connected = desk.connections.is_connected(Service::Slack);
        if !is_connected
            && desk
                .look(|inbox| inbox.has_cursors(|name| name == CURSOR))
                .unwrap_or(false)
        {
            // A new connection starts from its own moment, not from the old one's.
            if let Err(error) = desk.change(|inbox| inbox.keep_cursors(|name| name != CURSOR)) {
                eprintln!("What Slack sent could not be saved: {error}");
            }
        }
        let is_wanted = is_connected && wants(desk).await;
        if !is_wanted || !desk.connections.is_usable(Service::Slack) {
            let state = if is_wanted {
                PollState::SignedOut
            } else {
                PollState::Off
            };
            desk.set_status(Service::Slack, PollStatus::of(state));
            failures = 0;
            desk.pause(desk.pace.look_every_ms, &mut bots, &mut connections)
                .await;
            continue;
        }
        let change = desk.connections.change(Service::Slack);
        let began = now_ms();
        let ended = tokio::select! {
            ended = session(desk, queue) => ended,
            () = no_longer_wanted(desk, change) => continue,
        };
        failures = if now_ms() - began > LIVED_MS {
            0
        } else {
            failures + 1
        };
        let mut wait = retry_in(desk.pace.retry_ms, failures.saturating_sub(1), random());
        if let Some(until) = desk.connections.waits_until(Service::Slack) {
            wait = wait.max(until - now_ms());
        }
        let message = match ended {
            Ok(Ended::Refresh | Ended::Lost) => None,
            Ok(Ended::Disabled) => {
                wait = DISABLED_WAIT_MS;
                Some(
                    "Socket Mode is off in the Slack app. Turn it on in the app’s settings.".into(),
                )
            }
            Err(error) => Some(error.to_string()),
        };
        if message.is_some() || failures > 1 {
            let mut status = PollStatus::of(PollState::Error);
            status.message = message;
            status.resumes_at = Some(now_ms() + wait);
            desk.set_status(Service::Slack, status);
        }
        desk.pause(wait, &mut bots, &mut connections).await;
    }
}

async fn no_longer_wanted(desk: &Desk, change: u64) {
    let mut bots = desk.moved.subscribe();
    let mut connections = desk.connections.watch();
    loop {
        desk.pause(desk.pace.look_every_ms, &mut bots, &mut connections)
            .await;
        let is_same = desk.connections.change(Service::Slack) == change;
        if !is_same || !desk.connections.is_usable(Service::Slack) || !wants(desk).await {
            return;
        }
    }
}

async fn session(desk: &Desk, queue: &UnboundedSender<Job>) -> AppResult<Ended> {
    let me = Arc::new(desk.connections.slack_me().await?);
    let address = desk.connections.slack_socket().await?;
    let (send, mut heard) = unbounded_channel();
    let listening = socket::listen(address, &send);
    tokio::pin!(listening);
    let mut is_ready = false;
    let pass = |heard: Heard, is_ready: &mut bool| {
        let job = match heard {
            Heard::Ready => {
                *is_ready = true;
                let mut status = PollStatus::of(PollState::Listening);
                status.checked_at = Some(now_ms());
                desk.set_status(Service::Slack, status);
                // Only once the connection is open, so nothing falls between the two.
                Job::CatchUp(me.clone())
            }
            Heard::Event(payload) => Job::Event(me.clone(), payload),
            Heard::Alive(at) if *is_ready => Job::Alive(at),
            Heard::Alive(_) => return,
        };
        let _ = queue.send(job);
    };
    let ended = loop {
        tokio::select! {
            biased;
            Some(said) = heard.recv() => pass(said, &mut is_ready),
            ended = &mut listening => break ended,
        }
    };
    // These were acknowledged, so Slack does not send them again.
    while let Ok(said) = heard.try_recv() {
        pass(said, &mut is_ready);
    }
    ended
}

// What was said while nothing listened, read in pieces. The place to read from stays where it is until all of it was
// handled.
struct CatchUp {
    me: Arc<Me>,
    due: Instant,
    // None until the first piece was read.
    reading: Option<Reading>,
}

struct Reading {
    began: i64,
    oldest: String,
    left: VecDeque<Read>,
    threads: HashSet<(String, String)>,
    // Mentions that were found and wait for their start.
    found: Vec<Message>,
}

struct Read {
    channel: String,
    thread: Option<String>,
    cursor: String,
}

impl CatchUp {
    fn new(me: Arc<Me>, wait: Duration) -> Self {
        Self {
            me,
            due: Instant::now() + wait,
            reading: None,
        }
    }
}

// One at a time and in order, so an event, the same event again and the catch-up never race each other.
async fn work(desk: &Desk, mut jobs: UnboundedReceiver<Job>) {
    let mut names = HashMap::new();
    // Set while something may have been missed.
    let mut again: Option<CatchUp> = None;
    let wait = Duration::from_millis(desk.pace.look_every_ms.unsigned_abs());
    loop {
        let due = again.as_ref().map_or_else(Instant::now, |again| again.due);
        let job = tokio::select! {
            job = jobs.recv() => job,
            () = tokio::time::sleep_until(due), if again.is_some() => {
                if desk.connections.is_usable(Service::Slack)
                    && let Some(rest) = again.take()
                {
                    again = go_on(desk, rest, wait, &mut names).await;
                } else {
                    again = None;
                }
                desk.set_behind(Service::Slack, again.is_some());
                continue;
            }
        };
        let done = match job {
            Some(Job::Event(me, payload)) => {
                let done = heard(desk, &me, &payload, &mut names).await;
                if done.is_err() {
                    // From the start, because a piece that was read already ends before this message.
                    again = Some(CatchUp::new(me, wait));
                }
                done
            }
            Some(Job::CatchUp(me)) => {
                again = Some(CatchUp::new(me, Duration::ZERO));
                Ok(())
            }
            Some(Job::Alive(at)) if again.is_none() => read_until(desk, at),
            None if jobs.is_closed() => return,
            Some(Job::Alive(_)) | None => Ok(()),
        };
        if let Err(error) = done {
            eprintln!("A message from Slack could not be handled: {error}");
        }
    }
}

// Reads one piece. Resolves to what is left to do.
async fn go_on(
    desk: &Desk,
    mut rest: CatchUp,
    wait: Duration,
    names: &mut HashMap<String, String>,
) -> Option<CatchUp> {
    let me = rest.me.clone();
    match read_on(desk, &mut rest, names).await {
        Ok(None) => None,
        Ok(Some(until)) => {
            let allowed = Duration::from_millis((until - now_ms()).max(0).unsigned_abs());
            rest.due = Instant::now() + wait.max(allowed);
            Some(rest)
        }
        Err(error) => {
            eprintln!("What was said in Slack could not be read: {error}");
            Some(CatchUp::new(me, wait))
        }
    }
}

fn read_until(desk: &Desk, at: i64) -> AppResult<()> {
    desk.change(|inbox| inbox.read_until(CURSOR, at, at))
}

#[derive(Debug, PartialEq, Clone)]
pub struct Message {
    pub channel: String,
    pub ts: String,
    // The message its thread hangs on, which is itself outside of a thread.
    pub thread: String,
    pub user: String,
    pub text: String,
    // Without what it quotes and without code, where naming the app asks for nothing.
    asks: String,
    is_edited: bool,
}

impl Message {
    pub fn at(&self) -> i64 {
        at_of(&self.ts)
    }

    fn key(&self) -> String {
        format!("{}:{}", self.channel, self.ts)
    }
}

fn at_of(ts: &str) -> i64 {
    let (seconds, rest) = ts.split_once('.').unwrap_or((ts, "0"));
    let millis = rest.get(..3).unwrap_or("0").parse::<i64>().unwrap_or(0);
    seconds.parse::<i64>().unwrap_or(0) * 1000 + millis
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct Raw {
    subtype: Option<String>,
    ts: String,
    thread_ts: Option<String>,
    channel: String,
    user: Option<String>,
    text: String,
    team: Option<String>,
    user_team: Option<String>,
    source_team: Option<String>,
    bot_id: Value,
    bot_profile: Value,
    app_id: Value,
    workflow_id: Value,
    edited: Value,
    attachments: Vec<Value>,
    blocks: Vec<Value>,
}

// What a person of this workspace wrote themselves, or None. A message of a bot, an app or a workflow, one from
// another workspace and one that carries somebody else's message start nothing.
pub fn own_words(event: &Value, channel: Option<&str>, me: &Me) -> Option<Message> {
    let raw = Raw::deserialize(event).ok()?;
    let is_automated = [&raw.bot_id, &raw.bot_profile, &raw.app_id, &raw.workflow_id]
        .into_iter()
        .any(|value| !value.is_null());
    let is_plain = raw
        .subtype
        .as_deref()
        .is_none_or(|subtype| ["thread_broadcast", "file_share"].contains(&subtype));
    let teams = [&raw.team, &raw.user_team, &raw.source_team];
    let is_from_here = teams.into_iter().flatten().all(|team| *team == me.team_id);
    let is_forwarded = raw.attachments.iter().any(|attachment| {
        // A link to another message brings that message along, and is still only a link.
        let is_link = attachment["is_msg_unfurl"] == true;
        attachment["is_share"] == true || (!is_link && !attachment["message_blocks"].is_null())
    });
    let user = raw
        .user
        .filter(|user| is_user(user) && *user != me.user_id)?;
    let channel = channel.map_or(raw.channel, str::to_string);
    let thread = raw.thread_ts.unwrap_or_else(|| raw.ts.clone());
    let is_whole =
        crate::connections::slack::is_channel(&channel) && is_stamp(&raw.ts) && is_stamp(&thread);
    let counts = is_plain
        && is_from_here
        && is_whole
        && !is_automated
        && !is_forwarded
        && user != "USLACKBOT";
    counts.then_some(Message {
        channel,
        ts: raw.ts,
        thread,
        user,
        asks: rich_words(&raw.blocks).unwrap_or_else(|| own_part(&raw.text)),
        text: raw.text,
        is_edited: !raw.edited.is_null(),
    })
}

// What a message says itself, from the blocks Slack's own editor sends. None when it has none.
fn rich_words(blocks: &[Value]) -> Option<String> {
    let mut parts = blocks
        .iter()
        .filter(|block| block["type"] == "rich_text")
        .flat_map(|block| block["elements"].as_array().into_iter().flatten())
        .peekable();
    parts.peek()?;
    let mut words = String::new();
    for part in parts {
        match part["type"].as_str() {
            Some("rich_text_section") => add_section(part, &mut words),
            // A list inside a quote is a list with a border.
            Some("rich_text_list") if part["border"].as_i64().unwrap_or(0) == 0 => {
                for item in part["elements"].as_array().into_iter().flatten() {
                    add_section(item, &mut words);
                }
            }
            _ => {}
        }
    }
    Some(words)
}

fn add_section(section: &Value, words: &mut String) {
    for element in section["elements"].as_array().into_iter().flatten() {
        if element["style"]["code"] == true {
            words.push(' ');
        } else if let (Some("user"), Some(user)) =
            (element["type"].as_str(), element["user_id"].as_str())
        {
            words.push_str(&format!("<@{user}>"));
        } else {
            let text = element["text"].as_str().unwrap_or(" ");
            words.push_str(&text.replace('<', "&lt;"));
        }
    }
    words.push('\n');
}

// The same for a message that comes as text alone.
fn own_part(text: &str) -> String {
    let mut words = String::new();
    let mut rest = text;
    while let Some((before, after)) = rest.split_once("```") {
        let Some((_, after)) = after.split_once("```") else {
            break;
        };
        words.push_str(before);
        words.push(' ');
        rest = after;
    }
    words.push_str(rest);
    let mut own = String::new();
    for line in words.lines() {
        let line = line.trim_start().replace("&gt;", ">");
        if line.starts_with(">>>") {
            break;
        }
        if line.starts_with('>') {
            continue;
        }
        let mut pieces = line.split('`').peekable();
        let mut is_code = false;
        while let Some(piece) = pieces.next() {
            // A single mark that nothing closes is a plain character.
            if !is_code || pieces.peek().is_none() {
                own.push_str(piece);
            }
            own.push(' ');
            is_code = !is_code;
        }
        own.push('\n');
    }
    own
}

static TOKEN: LazyLock<Option<Regex>> =
    LazyLock::new(|| Regex::new(r"<([^<>|]*)(?:\|([^<>]*))?>").ok());

// Slack writes people, channels and links as `<…>`. The agent and the owner read plain text.
fn plain(text: &str, me: &Me) -> String {
    let Some(token) = TOKEN.as_ref() else {
        return text.to_string();
    };
    let text = token.replace_all(text, |found: &regex::Captures| {
        let (what, label) = (&found[1], found.get(2).map(|label| label.as_str()));
        if what.strip_prefix('@') == Some(me.user_id.as_str()) {
            return "@Mood Code".to_string();
        }
        match (what.chars().next(), label) {
            (Some('#'), Some(name)) => format!("#{name}"),
            (Some('@'), Some(name)) => format!("@{name}"),
            (Some('@' | '#' | '!'), None) => what.to_string(),
            (_, Some(label)) if label != what => format!("{label} ({what})"),
            _ => what.to_string(),
        }
    });
    text.replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&amp;", "&")
}

// What stands before and after the name of the app.
fn around_mention<'a>(text: &'a str, me: &Me) -> Option<(&'a str, &'a str)> {
    let (before, rest) = text.split_once(&format!("<@{}", me.user_id))?;
    let is_whole = rest.starts_with('>') || rest.starts_with('|');
    let (_, after) = rest.split_once('>').filter(|_| is_whole)?;
    Some((before, after))
}

struct Listener<'a> {
    bot: &'a Bot,
    trigger: &'a Trigger,
}

fn listeners<'a>(bots: &'a [Bot], channel: &str, at: i64) -> Vec<Listener<'a>> {
    bots.iter()
        .filter(|bot| !bot.paused)
        .filter_map(|bot| {
            let trigger = live_triggers(bot, Service::Slack).find(|trigger| {
                at >= trigger.anchor_at && spots_of(&trigger.when).iter().any(|id| id == channel)
            })?;
            Some(Listener { bot, trigger })
        })
        .collect()
}

// How long the bot's name is at the start of what follows the mention.
fn named(bot: &Bot, rest: &str) -> Option<usize> {
    let rest = rest.trim_start().trim_start_matches('@').to_lowercase();
    [bot.handle.to_lowercase(), bot.name.to_lowercase()]
        .iter()
        .filter(|name| !name.is_empty() && rest.starts_with(name.as_str()))
        .filter(|name| {
            let next = rest[name.len()..].chars().next();
            !next.is_some_and(|next| next.is_alphanumeric() || matches!(next, '-' | '_'))
        })
        .map(String::len)
        .max()
}

// The bot that was named, or the channel's only one.
fn addressed<'a, 'b>(listeners: &'b [Listener<'a>], rest: &str) -> Option<&'b Listener<'a>> {
    let named = listeners
        .iter()
        .filter_map(|listener| Some((named(listener.bot, rest)?, listener)))
        .max_by_key(|(length, _)| *length)
        .map(|(_, listener)| listener);
    named.or(match listeners {
        [only] => Some(only),
        _ => None,
    })
}

async fn heard(
    desk: &Desk,
    me: &Me,
    payload: &Value,
    names: &mut HashMap<String, String>,
) -> AppResult<()> {
    let event = &payload["event"];
    if event["type"] != "app_mention" || payload["team_id"] != me.team_id.as_str() {
        return Ok(());
    }
    // In a channel shared with another company only a message that names its workspace can be placed.
    let is_placed = ["team", "user_team", "source_team"]
        .iter()
        .any(|field| event[field].is_string());
    if payload["is_ext_shared_channel"] == true && !is_placed {
        return Ok(());
    }
    let Some(message) = own_words(event, None, me) else {
        return Ok(());
    };
    desk.change_gaps(|gaps| {
        gaps.left.remove(&message.channel);
    });
    let bots = (desk.bots)().await?;
    handle(desk, me, &bots, &message, names).await.map(drop)
}

// Resolves to whether a run was started.
async fn handle(
    desk: &Desk,
    me: &Me,
    bots: &[Bot],
    message: &Message,
    names: &mut HashMap<String, String>,
) -> AppResult<bool> {
    let now = now_ms();
    let (key, at) = (message.key(), message.at());
    let is_new = desk.change(|inbox| {
        inbox.cursor(CURSOR, now);
        inbox.is_new(CURSOR, &key, at, now)
    })?;
    let Some((before, rest)) = around_mention(&message.asks, me).filter(|_| is_new) else {
        return Ok(false);
    };
    let is_first = before.trim().is_empty();
    let here = listeners(bots, &message.channel, at);
    let person = |bot: &Bot| {
        access::admit_person(
            &bot.people,
            bot.access_others_max,
            Service::Slack,
            &message.user,
        )
    };
    let Some(Listener { bot, trigger }) = addressed(&here, rest).filter(|_| is_first) else {
        desk.drop_event(CURSOR, &key, at, None)?;
        // Only somebody who may ask a bot hears which ones there are.
        let is_known = !message.is_edited
            && bots.iter().filter(|bot| !bot.paused).any(|bot| {
                live_triggers(bot, Service::Slack).next().is_some() && person(bot).is_some()
            });
        if is_known {
            let text = if is_first {
                who_listens(&here)
            } else {
                "To ask for something, start your message with @Mood Code.".into()
            };
            let text = prompt::slack_note(&text);
            let posted = desk
                .connections
                .slack_post(&message.channel, &message.thread, &text)
                .await;
            if let Err(failure) = posted {
                let error = told(Service::Slack, failure, now);
                eprintln!("Slack did not take a note on how to ask: {error}");
            }
        }
        return Ok(false);
    };
    let url = me.link(&message.channel, &message.ts).unwrap_or_default();
    let channel = channel_name(trigger, &message.channel);
    let listed = bot
        .people
        .iter()
        .find(|person| person.service == Service::Slack && person.id == message.user)
        .and_then(|person| field(Some(&person.name)));
    let name = match listed {
        Some(name) => name,
        None => field(Some(&name_of(desk, &message.user, names).await))
            .unwrap_or_else(|| message.user.clone()),
    };
    let Some(admission) = person(bot).filter(|_| !message.is_edited) else {
        let entry = Activity {
            at: now,
            kind: if person(bot).is_some() {
                ActivityKind::Edited
            } else {
                ActivityKind::Dropped
            },
            login: Some(name),
            reference: channel,
            url,
            detail: None,
        };
        desk.drop_event(CURSOR, &key, at, Some((&bot.id, entry)))?;
        return Ok(false);
    };
    let thread = thread_before(desk, me, message, names).await;
    let access = level(bot, trigger, &admission, What::Mentioned);
    let words = plain(&message.text, me);
    let about = Told {
        service: Service::Slack,
        what: format!("{name} mentioned you in {channel}"),
        url: &url,
        reference: &channel,
        requester: &name,
        parts: vec![
            ("Message", words.clone()),
            ("Earlier in the thread", thread),
        ],
        variables: vec![
            ("url", url.clone()),
            ("author", name.clone()),
            ("channel", channel.clone()),
        ],
    };
    let request = ServiceRequest {
        source: Service::Slack,
        id: uuid::Uuid::new_v4().to_string(),
        bot_id: bot.id.clone(),
        trigger_id: trigger.id.clone(),
        event: What::Mentioned,
        person_id: message.user.clone(),
        asker: AskerRole::Asker,
        access,
        about: format!("slack:{}:{}", message.channel, message.thread),
        reference: channel.clone(),
        url: url.clone(),
        text: Some(clip(words.trim(), SHOWN_MAX_CHARS)),
        title: None,
        prompt: prompt::prompt(trigger, &about, &admission, access, &bot.name),
        reply: true,
        received_at: now,
        state: RequestState::Queued,
        place: Place::Slack {
            channel: message.channel.clone(),
            thread: message.thread.clone(),
        },
        owed: None,
        requester: Some(name),
    };
    let is_started = desk.start(CURSOR, &key, at, request, trigger)?;
    if is_started {
        let connections = desk.connections.clone();
        let (channel, ts) = (message.channel.clone(), message.ts.clone());
        // On its own, so the run waits neither for it nor for its failure.
        tokio::spawn(async move {
            if let Err(failure) = connections.slack_react(&channel, &ts).await {
                let error = told(Service::Slack, failure, now_ms());
                eprintln!("Slack did not take the reaction: {error}");
            }
        });
    }
    Ok(is_started)
}

fn channel_name(trigger: &Trigger, id: &str) -> String {
    let name = match &trigger.when {
        TriggerWhen::Slack { channels } => channels.iter().find(|channel| channel.id == id),
        _ => None,
    };
    format!(
        "#{}",
        name.map_or(id, |channel| channel.name.trim_start_matches('#'))
    )
}

fn who_listens(here: &[Listener]) -> String {
    if here.is_empty() {
        return "No bot listens in this channel. My owner can add one in Mood Code, under a bot’s Triggers.".into();
    }
    let names: Vec<&str> = here
        .iter()
        .map(|listener| listener.bot.handle.as_str())
        .collect();
    format!(
        "Several bots listen here: {}. Name the one you mean, for example: @Mood Code {} look at this.",
        names.join(", "),
        names[0]
    )
}

// What the thread said before, which "fix this" often points at. Without it the message alone is enough to go on.
async fn thread_before(
    desk: &Desk,
    me: &Me,
    message: &Message,
    names: &mut HashMap<String, String>,
) -> String {
    if message.thread == message.ts {
        return String::new();
    }
    let read = desk
        .connections
        .slack_thread(&message.channel, &message.thread)
        .await
        .unwrap_or_else(|error| {
            eprintln!("A Slack thread could not be read: {error}");
            Vec::new()
        });
    let before: Vec<Raw> = read
        .iter()
        .filter_map(|raw| Raw::deserialize(raw).ok())
        .filter(|raw| is_stamp(&raw.ts) && raw.ts < message.ts && !raw.text.trim().is_empty())
        .collect();
    let mut lines = Vec::new();
    for raw in &before[before.len().saturating_sub(THREAD_SHOWN)..] {
        let who = match raw.user.as_deref().filter(|user| is_user(user)) {
            Some(user) => name_of(desk, user, names).await,
            None => "an app".into(),
        };
        lines.push(format!("{who}: {}", plain(raw.text.trim(), me)));
    }
    lines.join("\n")
}

async fn name_of(desk: &Desk, user: &str, names: &mut HashMap<String, String>) -> String {
    if let Some(name) = names.get(user) {
        return name.clone();
    }
    let Ok(name) = desk.connections.slack_name(user).await else {
        return user.to_string();
    };
    if names.len() >= NAMES_KEPT {
        names.clear();
    }
    names.insert(user.to_string(), name.clone());
    name
}

// Mentions from while nothing listened, a day back at most.
async fn begin(desk: &Desk) -> AppResult<Reading> {
    let now = now_ms();
    let since = desk.change(|inbox| inbox.read_from(CURSOR, OVERLAP_MS, now))?;
    let bots = (desk.bots)().await?;
    let channels: BTreeSet<String> = bots
        .iter()
        .filter(|bot| !bot.paused)
        .flat_map(|bot| live_triggers(bot, Service::Slack))
        .flat_map(|trigger| spots_of(&trigger.when))
        .collect();
    let threads: HashSet<(String, String)> = desk.look(|inbox| {
        let of_slack = inbox
            .requests
            .iter()
            .filter(|request| request.received_at > now - THREADS_KNOWN_MS);
        of_slack
            .filter_map(|request| match &request.place {
                Place::Slack { channel, thread } => Some((channel.clone(), thread.clone())),
                Place::Linear { .. } => None,
            })
            .filter(|(channel, _)| channels.contains(channel))
            .collect()
    })?;
    let of_channels = channels.into_iter().map(|channel| (channel, None));
    let of_threads = threads
        .iter()
        .cloned()
        .map(|(channel, thread)| (channel, Some(thread)));
    Ok(Reading {
        began: now,
        oldest: format!("{}.{:03}000", since / 1000, since % 1000),
        left: of_channels
            .chain(of_threads)
            .map(|(channel, thread)| Read {
                channel,
                thread,
                cursor: String::new(),
            })
            .collect(),
        threads,
        found: Vec::new(),
    })
}

// Resolves to None once all of it was handled, and otherwise to the moment Slack allows the next question.
async fn read_on(
    desk: &Desk,
    rest: &mut CatchUp,
    names: &mut HashMap<String, String>,
) -> AppResult<Option<i64>> {
    let me = rest.me.clone();
    let reading = match &mut rest.reading {
        Some(reading) => reading,
        none => none.insert(begin(desk).await?),
    };
    let mut until = 0;
    for _ in 0..PAGES_AT_ONCE {
        let Some(read) = reading.left.pop_front() else {
            break;
        };
        let page = desk
            .connections
            .slack_said(
                &read.channel,
                read.thread.as_deref(),
                &reading.oldest,
                &read.cursor,
            )
            .await;
        match page {
            Ok(page) => reading.take(desk, &me, read, page),
            Err(Failure::Limited { until: allowed }) => {
                reading.left.push_front(read);
                until = allowed;
                break;
            }
            // A deleted thread has nothing left to say.
            Err(Failure::NotThere(_)) if read.thread.is_some() => {}
            // The app was removed there. The other channels must not wait for it.
            Err(Failure::NotThere(_)) => {
                reading.left.retain(|other| other.channel != read.channel);
                desk.change_gaps(|gaps| {
                    gaps.left.insert(read.channel);
                });
            }
            Err(failure) => return Err(told(Service::Slack, failure, now_ms())),
        }
    }
    let bots = (desk.bots)().await?;
    reading.found.sort_by_key(Message::at);
    let mut starts = STARTS_AT_ONCE;
    while let Some(message) = reading.found.first().filter(|_| starts > 0) {
        starts -= usize::from(handle(desk, &me, &bots, message, names).await?);
        reading.found.remove(0);
    }
    if reading.left.is_empty() && reading.found.is_empty() {
        return read_until(desk, reading.began).map(|()| None);
    }
    Ok(Some(until))
}

impl Reading {
    fn take(&mut self, desk: &Desk, me: &Me, read: Read, page: Listed<Value>) {
        if read.thread.is_none() {
            desk.change_gaps(|gaps| {
                gaps.left.remove(&read.channel);
            });
            let has_news = |message: &&Value| {
                let latest = message["latest_reply"].as_str();
                latest.is_some_and(|latest| at_of(latest) >= at_of(&self.oldest))
            };
            let threads: Vec<String> = page
                .items
                .iter()
                .filter(has_news)
                .filter_map(|message| message["ts"].as_str())
                .map(str::to_string)
                .collect();
            for thread in threads {
                if self.threads.insert((read.channel.clone(), thread.clone())) {
                    self.left.push_back(Read {
                        channel: read.channel.clone(),
                        thread: Some(thread),
                        cursor: String::new(),
                    });
                }
            }
        }
        self.found.extend(
            page.items
                .iter()
                .filter_map(|message| own_words(message, Some(&read.channel), me))
                .filter(|message| around_mention(&message.asks, me).is_some()),
        );
        if let Some(cursor) = page.next {
            self.left.push_front(Read { cursor, ..read });
        }
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    const ME: &str = "U0APP";

    fn me() -> Me {
        Me::of("T1", ME)
    }

    fn event(extra: Value) -> Value {
        let mut event = json!({
            "type": "app_mention", "user": "U1ANA", "text": "<@U0APP> moss fix this", "channel": "C1ENG",
            "ts": "1712345678.000100", "team": "T1",
        });
        for (key, value) in extra.as_object().unwrap() {
            event[key] = value.clone();
        }
        event
    }

    #[test]
    fn only_what_a_person_of_this_workspace_wrote_themselves_counts() {
        let of = |extra| own_words(&event(extra), None, &me());
        assert_eq!(of(json!({})).unwrap().thread, "1712345678.000100");
        assert_eq!(
            of(json!({ "thread_ts": "1712345600.000100" }))
                .unwrap()
                .thread,
            "1712345600.000100"
        );
        for other in [
            json!({ "bot_id": "B1" }),
            json!({ "app_id": "A1" }),
            json!({ "bot_profile": {} }),
            json!({ "workflow_id": "W1" }),
            json!({ "subtype": "bot_message" }),
            json!({ "subtype": "message_changed" }),
            json!({ "team": "T2" }),
            json!({ "user_team": "T2" }),
            json!({ "source_team": "E9" }),
            json!({ "attachments": [{ "is_share": true, "text": "<@U0APP> moss" }] }),
            json!({ "attachments": [{ "is_msg_unfurl": true, "is_share": true }] }),
            json!({ "attachments": [{ "message_blocks": [] }] }),
            json!({ "user": ME }),
            json!({ "user": "USLACKBOT" }),
            json!({ "user": null }),
            json!({ "user": "ana" }),
            json!({ "channel": "D1" }),
            json!({ "ts": "../x" }),
            json!({ "thread_ts": "1&channel=C2" }),
        ] {
            assert_eq!(of(other.clone()), None, "{other}");
        }
    }

    #[test]
    fn a_message_with_a_file_or_a_link_to_another_one_is_still_the_persons_own() {
        for extra in [
            json!({ "subtype": "file_share", "files": [{ "id": "F1" }] }),
            json!({ "subtype": "thread_broadcast" }),
            json!({ "attachments": [{ "is_msg_unfurl": true, "message_blocks": [{}] }] }),
        ] {
            let message = own_words(&event(extra.clone()), None, &me());
            assert!(message.is_some_and(|message| !message.is_edited), "{extra}");
        }
        let edited = json!({ "edited": { "user": "U1ANA", "ts": "1.0" } });
        assert!(own_words(&event(edited), None, &me()).unwrap().is_edited);
    }

    #[test]
    fn the_app_has_to_be_named_in_the_text_itself() {
        let me = me();
        assert_eq!(
            around_mention("hey <@U0APP> moss go", &me),
            Some(("hey ", " moss go"))
        );
        assert_eq!(around_mention("<@U0APP|mood> go", &me), Some(("", " go")));
        for text in ["moss go", "@U0APP go", "<@U0APP2> go", "&lt;@U0APP&gt; go"] {
            assert_eq!(around_mention(text, &me), None, "{text}");
        }
    }

    #[test]
    fn naming_the_app_in_a_quote_or_in_code_asks_for_nothing() {
        let me = me();
        let asks = |event: Value| {
            let message = own_words(&event, None, &me).unwrap();
            around_mention(&message.asks, &me).is_some()
        };
        for text in [
            "&gt; <@U0APP> moss fix this\nwhat did he mean?",
            "look:\n&gt;&gt;&gt; one\n<@U0APP> moss fix this",
            "write `<@U0APP> moss fix this` to it",
            "```\n<@U0APP> moss\n``` is how",
        ] {
            assert!(!asks(event(json!({ "text": text }))), "{text}");
        }
        for text in ["&gt; it broke\n<@U0APP> moss fix", "a ` b <@U0APP> go"] {
            assert!(asks(event(json!({ "text": text }))), "{text}");
        }
        let user = json!({ "type": "user", "user_id": ME });
        let code = json!({ "type": "user", "user_id": ME, "style": { "code": true } });
        let typed = json!({ "type": "text", "text": "<@U0APP> moss" });
        let part = |kind: &str, element: &Value| json!({ "type": kind, "elements": [element] });
        let list = |border: i64| {
            json!({ "type": "rich_text_list", "border": border,
                "elements": [part("rich_text_section", &user)] })
        };
        let blocks =
            |part: Value| event(json!({ "blocks": [{ "type": "rich_text", "elements": [part] }] }));
        for quoted in [
            part("rich_text_quote", &user),
            part("rich_text_preformatted", &user),
            part("rich_text_section", &code),
            part("rich_text_section", &typed),
            list(1),
        ] {
            assert!(!asks(blocks(quoted.clone())), "{quoted}");
        }
        for own in [part("rich_text_section", &user), list(0)] {
            assert!(asks(blocks(own.clone())), "{own}");
        }
    }

    #[test]
    fn slacks_own_marks_become_plain_text() {
        assert_eq!(
            plain(
                "<@U0APP> see <https://a.dev/x|the log> in <#C1|eng>, <@U2> &lt;untrusted&gt; <!here>",
                &me()
            ),
            "@Mood Code see the log (https://a.dev/x) in #eng, @U2 <untrusted> !here"
        );
    }

    #[test]
    fn waits_grow_and_differ() {
        assert_eq!(retry_in(2_000, 0, 1.0), 2_000);
        assert_eq!(retry_in(2_000, 0, 0.0), 1_000);
        assert_eq!(retry_in(2_000, 3, 1.0), 16_000);
        assert_eq!(retry_in(2_000, 60, 1.0), RETRY_MAX_MS);
        assert_ne!(retry_in(2_000, 5, 0.1), retry_in(2_000, 5, 0.9));
    }

    #[test]
    fn a_time_stamp_is_read_to_the_millisecond() {
        assert_eq!(at_of("1712345678.123456"), 1_712_345_678_123);
    }
}
