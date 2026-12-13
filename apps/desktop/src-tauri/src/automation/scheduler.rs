use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;

use chrono::{DateTime, Local, TimeZone};
use croner::Cron;
use croner::parser::{CronParser, Seconds, Year};
use notify::{RecursiveMode, Watcher};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::sync::Notify;

use crate::app::store::user_dir;
use crate::error::{AppError, AppResult, blocking};
use crate::skills::scan::read_meta;
use crate::workspace::fs::write_atomic;
use crate::workspace::projects::is_store_id;

const FIRED_EVENT: &str = "schedule-fired";
const TRIGGER_FIRED_EVENT: &str = "bot-trigger-fired";
const FILES_EVENT: &str = "schedule-files-changed";
const INSTRUCTIONS: &str = "INSTRUCTIONS.md";
const PROPOSED: &str = "INSTRUCTIONS.proposed.md";
// The improve turn writes here; only a turn that ended well renames it to PROPOSED, so a half-written file never shows.
const DRAFT: &str = "INSTRUCTIONS.draft.md";
const ROLE_FILES: [&str; 2] = ["CLAUDE.md", "AGENTS.md"];
// Monotonic sleeps stop while the Mac sleeps, so the loop re-reads the wall clock at least this often.
const GUARD_TICK: Duration = Duration::from_secs(60);
const LATE_AFTER_MS: i64 = 60_000;
const MAX_PREVIEW: usize = 10;
const MAX_SKILL_BYTES: u64 = 1024 * 1024;

const ROLE: &str = "\
# Schedule folder

This folder belongs to a Mood Code schedule. `INSTRUCTIONS.md` is the prompt an agent runs on its own at set times,
in another folder, with no one watching.

An agent here is asked to improve `INSTRUCTIONS.md` from one run's transcript:

- Write the complete proposed instructions to `INSTRUCTIONS.draft.md` and leave `INSTRUCTIONS.md` untouched; the owner
  applies or discards the proposal.
- Keep it a complete, self-contained prompt: what to do, where, what to produce and when to stop.
- Do not create other files in this folder and do not run the instructions yourself.
";

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Repeat {
    Manual,
    Hourly { minute: u8 },
    Daily { hour: u8, minute: u8 },
    Weekdays { hour: u8, minute: u8 },
    Weekly { weekday: u8, hour: u8, minute: u8 },
    Custom { cron: String },
}

impl Repeat {
    fn pattern(&self) -> Option<String> {
        match self {
            Self::Manual => None,
            Self::Hourly { minute } => Some(format!("{minute} * * * *")),
            Self::Daily { hour, minute } => Some(format!("{minute} {hour} * * *")),
            Self::Weekdays { hour, minute } => Some(format!("{minute} {hour} * * 1-5")),
            Self::Weekly {
                weekday,
                hour,
                minute,
            } => Some(format!("{minute} {hour} * * {weekday}")),
            Self::Custom { cron } => Some(cron.trim().to_owned()),
        }
    }

    pub fn cron(&self) -> AppResult<Option<Cron>> {
        let Some(pattern) = self.pattern() else {
            return Ok(None);
        };
        CronParser::builder()
            .seconds(Seconds::Disallowed)
            .year(Year::Disallowed)
            .build()
            .parse(&pattern)
            .map(Some)
            .map_err(|error| AppError::msg(format!("Not a valid 5-field cron pattern: {error}")))
    }
}

fn upcoming<Tz: TimeZone>(cron: &Cron, after: &DateTime<Tz>, count: usize) -> Vec<i64> {
    cron.iter_after(after.clone())
        .take(count)
        .map(|at| at.timestamp_millis())
        .collect()
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScheduleEntry {
    id: String,
    // Set on a bot's schedule trigger, whose `id` is the trigger's.
    #[serde(default)]
    bot_id: Option<String>,
    repeat: Repeat,
    enabled: bool,
    // Unix ms; due times at or before it are already handled (fired, skipped, or before the schedule was active).
    after: i64,
    running: bool,
}

struct Entry {
    id: String,
    bot_id: Option<String>,
    cron: Option<Cron>,
    enabled: bool,
    after: i64,
    running: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum FireKind {
    Run,
    RunLate,
    SkippedRunning,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScheduleFire {
    schedule_id: String,
    due_at: i64,
    fired_at: i64,
    kind: FireKind,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TriggerFire {
    bot_id: String,
    trigger_id: String,
    due_at: i64,
    fired_at: i64,
    kind: FireKind,
}

enum Fire {
    Schedule(ScheduleFire),
    Trigger(TriggerFire),
}

impl Fire {
    fn of(entry: &Entry, due_at: i64, fired_at: i64, kind: FireKind) -> Self {
        match &entry.bot_id {
            Some(bot_id) => Self::Trigger(TriggerFire {
                bot_id: bot_id.clone(),
                trigger_id: entry.id.clone(),
                due_at,
                fired_at,
                kind,
            }),
            None => Self::Schedule(ScheduleFire {
                schedule_id: entry.id.clone(),
                due_at,
                fired_at,
                kind,
            }),
        }
    }
}

// The frontend's `after` can trail one this loop already advanced, so the later of the two wins. A trailing `after`
// also means the frontend has not seen the latest fire yet, so its `running: false` is stale and the fire's stands.
fn merge_entries(current: &[Entry], incoming: Vec<ScheduleEntry>) -> Vec<Entry> {
    incoming
        .into_iter()
        .map(|entry| {
            let known = current.iter().find(|candidate| candidate.id == entry.id);
            let cron = entry.repeat.cron().unwrap_or_else(|error| {
                eprintln!("Schedule {} has an invalid repeat: {error}", entry.id);
                None
            });
            Entry {
                after: known.map_or(entry.after, |known| known.after.max(entry.after)),
                id: entry.id,
                bot_id: entry.bot_id,
                cron,
                enabled: entry.enabled,
                running: entry.running
                    || known.is_some_and(|known| known.running && known.after > entry.after),
            }
        })
        .collect()
}

// However many due times passed since `after` (app closed, Mac asleep), a schedule fires once.
fn due_fires<Tz: TimeZone>(entries: &mut [Entry], now: &DateTime<Tz>) -> Vec<Fire> {
    let now_ms = now.timestamp_millis();
    entries
        .iter_mut()
        .filter_map(|entry| {
            if !entry.enabled {
                return None;
            }
            let due = entry
                .cron
                .as_ref()?
                .find_previous_occurrence(now, true)
                .ok()?
                .timestamp_millis();
            if due <= entry.after {
                return None;
            }
            entry.after = now_ms;
            let kind = if entry.running {
                FireKind::SkippedRunning
            } else if now_ms - due > LATE_AFTER_MS {
                FireKind::RunLate
            } else {
                FireKind::Run
            };
            entry.running = true;
            Some(Fire::of(entry, due, now_ms, kind))
        })
        .collect()
}

fn next_due<Tz: TimeZone>(entries: &[Entry], now: &DateTime<Tz>) -> Option<i64> {
    let now_ms = now.timestamp_millis();
    entries
        .iter()
        .filter(|entry| entry.enabled)
        .filter_map(|entry| {
            let from = now
                .timezone()
                .timestamp_millis_opt(entry.after.max(now_ms))
                .single()?;
            let next = entry
                .cron
                .as_ref()?
                .find_next_occurrence(&from, false)
                .ok()?;
            Some(next.timestamp_millis())
        })
        .min()
}

// Automations and bots' schedule triggers sync their own lists, so one never replaces the other's.
#[derive(Default)]
struct Lists {
    schedules: Vec<Entry>,
    triggers: Vec<Entry>,
}

#[derive(Default)]
pub struct Scheduler {
    entries: Mutex<Lists>,
    changed: Notify,
    watcher: Mutex<Option<notify::RecommendedWatcher>>,
}

impl Scheduler {
    fn tick<Tz: TimeZone>(&self, now: &DateTime<Tz>) -> Option<(Vec<Fire>, Option<i64>)> {
        let mut lists = self.entries.lock().ok()?;
        let mut fires = due_fires(&mut lists.schedules, now);
        fires.extend(due_fires(&mut lists.triggers, now));
        let next = [
            next_due(&lists.schedules, now),
            next_due(&lists.triggers, now),
        ]
        .into_iter()
        .flatten()
        .min();
        Some((fires, next))
    }
}

fn poisoned<T>(_: T) -> AppError {
    AppError::msg("The scheduler is unavailable.")
}

pub fn start(app: &AppHandle) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move { run_loop(app).await });
}

async fn run_loop(app: AppHandle) {
    let scheduler = app.state::<Scheduler>();
    loop {
        let now = Local::now();
        let Some((fires, next)) = scheduler.tick(&now) else {
            eprintln!("The scheduler stopped: its state is poisoned");
            return;
        };
        for fire in fires {
            let sent = match &fire {
                Fire::Schedule(fire) => app.emit(FIRED_EVENT, fire),
                Fire::Trigger(fire) => app.emit(TRIGGER_FIRED_EVENT, fire),
            };
            if let Err(error) = sent {
                eprintln!("Could not send a schedule run to the window: {error}");
            }
        }
        // A few ms past the due time, so the wall clock has surely reached it when the loop wakes.
        let wait = next.map_or(GUARD_TICK, |at| {
            let millis = u64::try_from(at - now.timestamp_millis() + 5).unwrap_or(0);
            Duration::from_millis(millis).min(GUARD_TICK)
        });
        tokio::select! {
            () = tokio::time::sleep(wait) => {}
            () = scheduler.changed.notified() => {}
        }
    }
}

#[tauri::command]
pub async fn scheduler_sync(
    state: State<'_, Scheduler>,
    entries: Vec<ScheduleEntry>,
) -> AppResult<()> {
    {
        let mut lists = state.entries.lock().map_err(poisoned)?;
        let entries = entries
            .into_iter()
            .filter(|entry| entry.bot_id.is_none())
            .collect();
        lists.schedules = merge_entries(&lists.schedules, entries);
    }
    state.changed.notify_one();
    Ok(())
}

#[tauri::command]
pub async fn scheduler_sync_triggers(
    state: State<'_, Scheduler>,
    entries: Vec<ScheduleEntry>,
) -> AppResult<()> {
    {
        let mut lists = state.entries.lock().map_err(poisoned)?;
        let entries = entries
            .into_iter()
            .filter(|entry| entry.bot_id.is_some())
            .collect();
        lists.triggers = merge_entries(&lists.triggers, entries);
    }
    state.changed.notify_one();
    Ok(())
}

#[tauri::command]
pub async fn schedule_preview(repeat: Repeat, count: usize) -> AppResult<Vec<i64>> {
    Ok(match repeat.cron()? {
        Some(cron) => upcoming(&cron, &Local::now(), count.min(MAX_PREVIEW)),
        None => Vec::new(),
    })
}

fn schedules_root(app: &AppHandle) -> AppResult<PathBuf> {
    Ok(user_dir(app)?.join("schedules"))
}

fn schedule_path(app: &AppHandle, schedule_id: &str) -> AppResult<PathBuf> {
    if !is_store_id(schedule_id) {
        return Err(AppError::msg("Invalid schedule id."));
    }
    Ok(schedules_root(app)?.join(schedule_id))
}

fn schedule_id_of(roots: &[PathBuf], path: &Path) -> Option<String> {
    roots
        .iter()
        .find_map(|root| path.strip_prefix(root).ok())
        .and_then(|rest| rest.components().next())
        .map(|first| first.as_os_str().to_string_lossy().into_owned())
}

// FSEvents reports resolved paths (/private/tmp for /tmp), so both spellings of the root are matched.
fn watch_schedules(app: &AppHandle, scheduler: &Scheduler, root: &Path) -> AppResult<()> {
    let mut slot = scheduler.watcher.lock().map_err(poisoned)?;
    if slot.is_some() {
        return Ok(());
    }
    let roots = vec![root.to_path_buf(), std::fs::canonicalize(root)?];
    let emitter = app.clone();
    let mut watcher = notify::recommended_watcher(move |result: notify::Result<notify::Event>| {
        let Ok(event) = result else { return };
        let mut ids: Vec<String> = event
            .paths
            .iter()
            .filter_map(|path| schedule_id_of(&roots, path))
            .collect();
        ids.sort();
        ids.dedup();
        for id in ids {
            let _ = emitter.emit(FILES_EVENT, id);
        }
    })?;
    watcher.watch(root, RecursiveMode::Recursive)?;
    *slot = Some(watcher);
    Ok(())
}

fn prepare_folder(dir: &Path) -> AppResult<()> {
    std::fs::create_dir_all(dir)?;
    for name in ROLE_FILES {
        let path = dir.join(name);
        if std::fs::read_to_string(&path).ok().as_deref() != Some(ROLE) {
            write_atomic(&path, ROLE.as_bytes())?;
        }
    }
    let instructions = dir.join(INSTRUCTIONS);
    if !instructions.exists() {
        write_atomic(&instructions, b"")?;
    }
    Ok(())
}

#[tauri::command]
pub async fn schedule_dir(
    app: AppHandle,
    state: State<'_, Scheduler>,
    schedule_id: String,
) -> AppResult<String> {
    let dir = schedule_path(&app, &schedule_id)?;
    let prepared = dir.clone();
    blocking(move || prepare_folder(&prepared)).await?;
    watch_schedules(&app, &state, &schedules_root(&app)?)?;
    Ok(dir.to_string_lossy().into_owned())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScheduleFiles {
    instructions: String,
    proposed: Option<String>,
}

fn read_optional(path: &Path) -> AppResult<Option<String>> {
    match std::fs::read_to_string(path) {
        Ok(text) => Ok(Some(text)),
        Err(error) if error.kind() == ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error.into()),
    }
}

#[tauri::command]
pub async fn schedule_files(app: AppHandle, schedule_id: String) -> AppResult<ScheduleFiles> {
    let dir = schedule_path(&app, &schedule_id)?;
    blocking(move || {
        Ok(ScheduleFiles {
            instructions: read_optional(&dir.join(INSTRUCTIONS))?.unwrap_or_default(),
            proposed: read_optional(&dir.join(PROPOSED))?,
        })
    })
    .await
}

#[tauri::command]
pub async fn schedule_write_instructions(
    app: AppHandle,
    schedule_id: String,
    text: String,
) -> AppResult<()> {
    let dir = schedule_path(&app, &schedule_id)?;
    blocking(move || {
        std::fs::create_dir_all(&dir)?;
        write_atomic(&dir.join(INSTRUCTIONS), text.as_bytes())
    })
    .await
}

#[tauri::command]
pub async fn schedule_resolve_proposal(
    app: AppHandle,
    schedule_id: String,
    apply: bool,
) -> AppResult<()> {
    let dir = schedule_path(&app, &schedule_id)?;
    blocking(move || resolve_proposal(&dir, apply)).await
}

fn resolve_proposal(dir: &Path, apply: bool) -> AppResult<()> {
    let proposed = dir.join(PROPOSED);
    let result = if apply {
        std::fs::rename(&proposed, dir.join(INSTRUCTIONS))
    } else {
        std::fs::remove_file(&proposed)
    };
    match result {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == ErrorKind::NotFound && !apply => Ok(()),
        Err(error) if error.kind() == ErrorKind::NotFound => {
            Err(AppError::msg("There is no proposal to apply."))
        }
        Err(error) => Err(error.into()),
    }
}

#[tauri::command]
pub async fn schedule_finish_draft(
    app: AppHandle,
    schedule_id: String,
    keep: bool,
) -> AppResult<bool> {
    let dir = schedule_path(&app, &schedule_id)?;
    blocking(move || finish_draft(&dir, keep)).await
}

// True when a kept draft became the proposal.
fn finish_draft(dir: &Path, keep: bool) -> AppResult<bool> {
    let draft = dir.join(DRAFT);
    let result = if keep {
        std::fs::rename(&draft, dir.join(PROPOSED))
    } else {
        std::fs::remove_file(&draft)
    };
    match result {
        Ok(()) => Ok(keep),
        Err(error) if error.kind() == ErrorKind::NotFound => Ok(false),
        Err(error) => Err(error.into()),
    }
}

#[tauri::command]
pub async fn schedule_remove(app: AppHandle, schedule_id: String) -> AppResult<()> {
    let dir = schedule_path(&app, &schedule_id)?;
    blocking(move || match std::fs::remove_dir_all(&dir) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == ErrorKind::NotFound => Ok(()),
        Err(error) => Err(error.into()),
    })
    .await
}

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportableTask {
    folder: String,
    name: String,
    description: String,
    instructions: String,
}

fn parse_skill(folder: &str, text: &str) -> ImportableTask {
    let (meta, body) = read_meta(text);
    let name = meta
        .name
        .map(|name| name.trim().to_owned())
        .filter(|name| !name.is_empty())
        .unwrap_or_else(|| folder.to_owned());
    ImportableTask {
        folder: folder.to_owned(),
        name,
        description: meta.description.unwrap_or_default().trim().to_owned(),
        instructions: body.trim().to_owned(),
    }
}

fn list_tasks(root: &Path) -> AppResult<Vec<ImportableTask>> {
    let listing = match std::fs::read_dir(root) {
        Ok(listing) => listing,
        Err(error) if error.kind() == ErrorKind::NotFound => return Ok(Vec::new()),
        Err(error) => return Err(error.into()),
    };
    let mut tasks: Vec<ImportableTask> = listing
        .filter_map(Result::ok)
        .filter_map(|entry| {
            let skill = entry.path().join("SKILL.md");
            let size = std::fs::metadata(&skill).ok()?.len();
            if size > MAX_SKILL_BYTES {
                return None;
            }
            let text = std::fs::read_to_string(&skill).ok()?;
            Some(parse_skill(&entry.file_name().to_string_lossy(), &text))
        })
        .collect();
    tasks.sort_by_key(|task| task.name.to_lowercase());
    Ok(tasks)
}

#[tauri::command]
pub async fn schedule_import_list(app: AppHandle) -> AppResult<Vec<ImportableTask>> {
    let root = app
        .path()
        .home_dir()?
        .join(".claude")
        .join("scheduled-tasks");
    blocking(move || list_tasks(&root)).await
}

#[cfg(test)]
mod tests {
    use chrono::{NaiveDate, Utc};
    use chrono_tz::America::New_York;
    use chrono_tz::Tz;

    use super::*;

    fn local(y: i32, mo: u32, d: u32, h: u32, mi: u32) -> DateTime<Tz> {
        let naive = NaiveDate::from_ymd_opt(y, mo, d)
            .unwrap()
            .and_hms_opt(h, mi, 0)
            .unwrap();
        New_York.from_local_datetime(&naive).earliest().unwrap()
    }

    fn next(repeat: Repeat, after: DateTime<Tz>) -> DateTime<Tz> {
        let cron = repeat.cron().unwrap().unwrap();
        cron.find_next_occurrence(&after, false).unwrap()
    }

    fn wall(at: &DateTime<Tz>) -> String {
        at.format("%a %Y-%m-%d %H:%M %Z").to_string()
    }

    fn entry(repeat: Repeat, after: DateTime<Tz>) -> Entry {
        Entry {
            id: "s1".into(),
            bot_id: None,
            cron: repeat.cron().unwrap(),
            enabled: true,
            after: after.timestamp_millis(),
            running: false,
        }
    }

    const DAILY_8: Repeat = Repeat::Daily { hour: 8, minute: 0 };

    fn kind_of(fire: &Fire) -> FireKind {
        match fire {
            Fire::Schedule(fire) => fire.kind,
            Fire::Trigger(fire) => fire.kind,
        }
    }

    fn due_of(fire: &Fire) -> i64 {
        match fire {
            Fire::Schedule(fire) => fire.due_at,
            Fire::Trigger(fire) => fire.due_at,
        }
    }

    #[test]
    fn hourly_runs_at_the_minute_of_the_next_hour() {
        let at = next(Repeat::Hourly { minute: 15 }, local(2026, 6, 10, 10, 20));
        assert_eq!(wall(&at), "Wed 2026-06-10 11:15 EDT");
    }

    #[test]
    fn daily_keeps_the_local_time_across_dst_changes() {
        let spring = next(DAILY_8, local(2026, 3, 7, 9, 0));
        assert_eq!(wall(&spring), "Sun 2026-03-08 08:00 EDT");
        assert_eq!(
            spring.with_timezone(&Utc).format("%H:%M").to_string(),
            "12:00"
        );
        let fall = next(DAILY_8, local(2026, 10, 31, 9, 0));
        assert_eq!(wall(&fall), "Sun 2026-11-01 08:00 EST");
        assert_eq!(
            fall.with_timezone(&Utc).format("%H:%M").to_string(),
            "13:00"
        );
    }

    #[test]
    fn daily_in_the_spring_gap_runs_once_right_after_it() {
        let at = next(
            Repeat::Daily {
                hour: 2,
                minute: 30,
            },
            local(2026, 3, 8, 0, 0),
        );
        assert_eq!(wall(&at), "Sun 2026-03-08 03:00 EDT");
    }

    #[test]
    fn daily_in_the_repeated_fall_hour_runs_once() {
        let repeat = Repeat::Daily {
            hour: 1,
            minute: 30,
        };
        let first = next(repeat.clone(), local(2026, 11, 1, 0, 0));
        assert_eq!(wall(&first), "Sun 2026-11-01 01:30 EDT");
        let second = next(repeat, first);
        assert_eq!(wall(&second), "Mon 2026-11-02 01:30 EST");
    }

    #[test]
    fn weekdays_skip_the_weekend() {
        let friday_after = local(2026, 6, 12, 10, 0);
        let at = next(Repeat::Weekdays { hour: 9, minute: 0 }, friday_after);
        assert_eq!(wall(&at), "Mon 2026-06-15 09:00 EDT");
    }

    #[test]
    fn weekly_runs_on_its_weekday() {
        let repeat = Repeat::Weekly {
            weekday: 0,
            hour: 18,
            minute: 5,
        };
        assert_eq!(
            wall(&next(repeat, local(2026, 6, 10, 10, 0))),
            "Sun 2026-06-14 18:05 EDT"
        );
    }

    #[test]
    fn custom_cron_and_preview() {
        let cron = Repeat::Custom {
            cron: " */20 9-10 * * 1-5 ".into(),
        }
        .cron()
        .unwrap()
        .unwrap();
        let times: Vec<String> = upcoming(&cron, &local(2026, 6, 12, 10, 30), 3)
            .into_iter()
            .map(|ms| wall(&New_York.timestamp_millis_opt(ms).unwrap()))
            .collect();
        assert_eq!(
            times,
            [
                "Fri 2026-06-12 10:40 EDT",
                "Mon 2026-06-15 09:00 EDT",
                "Mon 2026-06-15 09:20 EDT"
            ]
        );
    }

    #[test]
    fn invalid_patterns_are_rejected_and_manual_has_none() {
        for cron in ["", "* * * *", "0 0 * * * *", "61 * * * *", "nonsense"] {
            assert!(
                Repeat::Custom { cron: cron.into() }.cron().is_err(),
                "{cron:?}"
            );
        }
        assert!(Repeat::Hourly { minute: 60 }.cron().is_err());
        assert!(Repeat::Manual.cron().unwrap().is_none());
    }

    #[test]
    fn repeat_reads_the_wire_format() {
        let repeat: Repeat =
            serde_json::from_str(r#"{"type":"weekly","weekday":1,"hour":7,"minute":30}"#).unwrap();
        assert_eq!(
            repeat,
            Repeat::Weekly {
                weekday: 1,
                hour: 7,
                minute: 30
            }
        );
    }

    #[test]
    fn a_due_run_fires_on_time_once() {
        let mut entries = [entry(DAILY_8, local(2026, 6, 9, 9, 0))];
        let now = local(2026, 6, 10, 8, 0) + chrono::Duration::milliseconds(300);
        let fires = due_fires(&mut entries, &now);
        assert_eq!(fires.len(), 1);
        assert_eq!(kind_of(&fires[0]), FireKind::Run);
        assert_eq!(
            due_of(&fires[0]),
            local(2026, 6, 10, 8, 0).timestamp_millis()
        );
        assert!(due_fires(&mut entries, &(now + chrono::Duration::seconds(30))).is_empty());
    }

    #[test]
    fn runs_missed_while_closed_fire_once_late() {
        let mut entries = [entry(DAILY_8, local(2026, 6, 6, 9, 0))];
        let now = local(2026, 6, 10, 12, 0);
        let fires = due_fires(&mut entries, &now);
        assert_eq!(fires.len(), 1);
        assert_eq!(kind_of(&fires[0]), FireKind::RunLate);
        assert_eq!(
            due_of(&fires[0]),
            local(2026, 6, 10, 8, 0).timestamp_millis()
        );
        assert_eq!(entries[0].after, now.timestamp_millis());
        assert!(due_fires(&mut entries, &now).is_empty());
        assert_eq!(
            next_due(&entries, &now),
            Some(local(2026, 6, 11, 8, 0).timestamp_millis())
        );
    }

    #[test]
    fn a_run_still_going_makes_the_next_one_skip() {
        let mut entries = [entry(
            Repeat::Hourly { minute: 0 },
            local(2026, 6, 10, 9, 0),
        )];
        entries[0].running = true;
        let fires = due_fires(&mut entries, &local(2026, 6, 10, 10, 0));
        assert_eq!(fires.len(), 1);
        assert_eq!(kind_of(&fires[0]), FireKind::SkippedRunning);
        assert!(due_fires(&mut entries, &local(2026, 6, 10, 10, 0)).is_empty());
    }

    #[test]
    fn paused_and_manual_schedules_never_fire() {
        let mut paused = entry(DAILY_8, local(2026, 6, 1, 0, 0));
        paused.enabled = false;
        let mut entries = [paused, entry(Repeat::Manual, local(2026, 6, 1, 0, 0))];
        let now = local(2026, 6, 10, 12, 0);
        assert!(due_fires(&mut entries, &now).is_empty());
        assert_eq!(next_due(&entries, &now), None);
    }

    #[test]
    fn a_new_schedule_does_not_fire_for_times_before_it_existed() {
        let mut entries = [entry(DAILY_8, local(2026, 6, 10, 9, 0))];
        assert!(due_fires(&mut entries, &local(2026, 6, 10, 9, 30)).is_empty());
    }

    #[test]
    fn sync_keeps_the_later_after() {
        let current = vec![Entry {
            after: 500,
            ..entry(DAILY_8, local(2026, 6, 10, 9, 0))
        }];
        let incoming = |after| ScheduleEntry {
            id: "s1".into(),
            bot_id: None,
            repeat: DAILY_8,
            enabled: true,
            after,
            running: false,
        };
        assert_eq!(merge_entries(&current, vec![incoming(100)])[0].after, 500);
        assert_eq!(merge_entries(&current, vec![incoming(900)])[0].after, 900);
        assert!(merge_entries(&current, vec![]).is_empty());

        let fired = vec![Entry {
            after: 500,
            running: true,
            ..entry(DAILY_8, local(2026, 6, 10, 9, 0))
        }];
        assert!(merge_entries(&fired, vec![incoming(100)])[0].running);
        assert!(!merge_entries(&fired, vec![incoming(500)])[0].running);
    }

    #[test]
    fn fires_serialize_for_the_frontend() {
        let fire = ScheduleFire {
            schedule_id: "s1".into(),
            due_at: 1,
            fired_at: 2,
            kind: FireKind::SkippedRunning,
        };
        assert_eq!(
            serde_json::to_string(&fire).unwrap(),
            r#"{"scheduleId":"s1","dueAt":1,"firedAt":2,"kind":"skippedRunning"}"#
        );
    }

    #[test]
    fn a_bot_trigger_fires_as_a_trigger_and_serializes_with_its_bot() {
        let mut entries = [Entry {
            id: "t1".into(),
            bot_id: Some("b1".into()),
            ..entry(DAILY_8, local(2026, 6, 9, 9, 0))
        }];
        let fires = due_fires(&mut entries, &local(2026, 6, 10, 8, 0));
        let [Fire::Trigger(fire)] = fires.as_slice() else {
            panic!("expected one trigger fire");
        };
        assert_eq!(
            serde_json::to_value(fire).unwrap(),
            serde_json::json!({
                "botId": "b1",
                "triggerId": "t1",
                "dueAt": local(2026, 6, 10, 8, 0).timestamp_millis(),
                "firedAt": local(2026, 6, 10, 8, 0).timestamp_millis(),
                "kind": "run"
            })
        );
    }

    #[test]
    fn schedules_and_triggers_sync_without_replacing_each_other() {
        let scheduler = Scheduler::default();
        let wire = |id: &str, bot: Option<&str>| ScheduleEntry {
            id: id.into(),
            bot_id: bot.map(Into::into),
            repeat: DAILY_8,
            enabled: true,
            after: local(2026, 6, 9, 9, 0).timestamp_millis(),
            running: false,
        };
        {
            let mut lists = scheduler.entries.lock().unwrap();
            lists.schedules = merge_entries(&lists.schedules, vec![wire("s1", None)]);
            lists.triggers = merge_entries(&lists.triggers, vec![wire("t1", Some("b1"))]);
        }
        let (fires, next) = scheduler.tick(&local(2026, 6, 10, 8, 0)).unwrap();
        assert_eq!(fires.len(), 2);
        assert!(matches!(fires[0], Fire::Schedule(_)));
        assert!(matches!(fires[1], Fire::Trigger(_)));
        assert_eq!(next, Some(local(2026, 6, 11, 8, 0).timestamp_millis()));
    }

    #[test]
    fn an_entry_without_a_bot_reads_as_an_automation() {
        let entry: ScheduleEntry = serde_json::from_str(
            r#"{"id":"s1","repeat":{"type":"manual"},"enabled":true,"after":0,"running":false}"#,
        )
        .unwrap();
        assert_eq!(entry.bot_id, None);
    }

    #[test]
    fn skill_front_matter_gives_name_and_description() {
        let text = "---\nname: job-responses\ndescription: \"Answer recruiter mail: draft replies\"\n---\n\n# Steps\n\nRead the inbox.\n";
        assert_eq!(
            parse_skill("job-responses", text),
            ImportableTask {
                folder: "job-responses".into(),
                name: "job-responses".into(),
                description: "Answer recruiter mail: draft replies".into(),
                instructions: "# Steps\n\nRead the inbox.".into(),
            }
        );
    }

    #[test]
    fn skill_without_front_matter_uses_the_folder_name() {
        let task = parse_skill(
            "daily-digest",
            "Summarize the news.\n---\nnot front matter\n",
        );
        assert_eq!(task.name, "daily-digest");
        assert_eq!(task.description, "");
        assert_eq!(
            task.instructions,
            "Summarize the news.\n---\nnot front matter"
        );
    }

    #[test]
    fn skill_with_crlf_and_a_folded_description() {
        let text = "\u{feff}---\r\nname: Weekly report\r\ndescription: >\r\n  Two lines\r\n  folded\r\n---\r\nDo it.\r\n";
        let task = parse_skill("weekly", text);
        assert_eq!(task.name, "Weekly report");
        assert_eq!(task.description, "Two lines folded");
        assert_eq!(task.instructions, "Do it.");
    }

    #[test]
    fn skill_with_an_unquoted_colon_in_the_description() {
        let text = "---\nname: stickman-episode\ndescription: Mondays and Thursdays: start one episode\n---\nGo.";
        let task = parse_skill("stickman-episode", text);
        assert_eq!(task.name, "stickman-episode");
        assert_eq!(task.description, "Mondays and Thursdays: start one episode");
        assert_eq!(task.instructions, "Go.");
    }

    #[test]
    fn unclosed_front_matter_is_kept_as_instructions() {
        let task = parse_skill("broken", "---\nname: x\nno end\n");
        assert_eq!(task.name, "broken");
        assert_eq!(task.instructions, "---\nname: x\nno end");
    }

    #[test]
    fn list_tasks_reads_each_skill_and_ignores_the_rest() {
        let root = tempfile::tempdir().unwrap();
        let make = |folder: &str, text: Option<&str>| {
            let dir = root.path().join(folder);
            std::fs::create_dir_all(&dir).unwrap();
            if let Some(text) = text {
                std::fs::write(dir.join("SKILL.md"), text).unwrap();
            }
        };
        make(
            "b-task",
            Some("---\nname: Beta\ndescription: second\n---\nB"),
        );
        make("a-task", Some("---\nname: alpha\n---\nA"));
        make("empty", None);
        std::fs::write(root.path().join("stray.md"), "x").unwrap();
        let tasks = list_tasks(root.path()).unwrap();
        let names: Vec<&str> = tasks.iter().map(|task| task.name.as_str()).collect();
        assert_eq!(names, ["alpha", "Beta"]);
        assert!(list_tasks(&root.path().join("missing")).unwrap().is_empty());
    }

    #[test]
    fn prepare_folder_writes_role_files_and_keeps_instructions() {
        let root = tempfile::tempdir().unwrap();
        let dir = root.path().join("s1");
        prepare_folder(&dir).unwrap();
        assert_eq!(
            std::fs::read_to_string(dir.join("CLAUDE.md")).unwrap(),
            ROLE
        );
        assert_eq!(
            std::fs::read_to_string(dir.join("AGENTS.md")).unwrap(),
            ROLE
        );
        std::fs::write(dir.join(INSTRUCTIONS), "keep me").unwrap();
        prepare_folder(&dir).unwrap();
        assert_eq!(
            std::fs::read_to_string(dir.join(INSTRUCTIONS)).unwrap(),
            "keep me"
        );
    }

    #[test]
    fn only_apply_replaces_the_instructions() {
        let root = tempfile::tempdir().unwrap();
        let dir = root.path();
        std::fs::write(dir.join(INSTRUCTIONS), "old").unwrap();
        std::fs::write(dir.join(PROPOSED), "new").unwrap();
        resolve_proposal(dir, false).unwrap();
        assert_eq!(
            std::fs::read_to_string(dir.join(INSTRUCTIONS)).unwrap(),
            "old"
        );
        assert!(!dir.join(PROPOSED).exists());
        assert!(resolve_proposal(dir, true).is_err());
        std::fs::write(dir.join(PROPOSED), "new").unwrap();
        resolve_proposal(dir, true).unwrap();
        assert_eq!(
            std::fs::read_to_string(dir.join(INSTRUCTIONS)).unwrap(),
            "new"
        );
        assert!(!dir.join(PROPOSED).exists());
    }

    #[test]
    fn only_a_kept_draft_becomes_the_proposal() {
        let root = tempfile::tempdir().unwrap();
        let dir = root.path();
        assert!(!finish_draft(dir, true).unwrap());
        std::fs::write(dir.join(DRAFT), "half").unwrap();
        assert!(!finish_draft(dir, false).unwrap());
        assert!(!dir.join(DRAFT).exists());
        assert!(!dir.join(PROPOSED).exists());
        std::fs::write(dir.join(DRAFT), "whole").unwrap();
        assert!(finish_draft(dir, true).unwrap());
        assert_eq!(
            std::fs::read_to_string(dir.join(PROPOSED)).unwrap(),
            "whole"
        );
        assert!(!dir.join(DRAFT).exists());
    }

    #[test]
    fn schedule_id_of_takes_the_first_folder_under_either_root() {
        let roots = vec![
            PathBuf::from("/tmp/x/schedules"),
            PathBuf::from("/private/tmp/x/schedules"),
        ];
        assert_eq!(
            schedule_id_of(
                &roots,
                Path::new("/private/tmp/x/schedules/abc/INSTRUCTIONS.md")
            ),
            Some("abc".into())
        );
        assert_eq!(schedule_id_of(&roots, Path::new("/elsewhere/abc")), None);
    }
}
