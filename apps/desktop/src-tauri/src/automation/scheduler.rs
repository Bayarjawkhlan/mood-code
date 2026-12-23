use std::sync::Mutex;
use std::time::Duration;

use chrono::{DateTime, Local, TimeZone};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::sync::Notify;

use super::repeat::{Repeat, Timing};
use crate::error::{AppError, AppResult};

const FIRED_EVENT: &str = "schedule-fired";
const TRIGGER_FIRED_EVENT: &str = "bot-trigger-fired";
// Monotonic sleeps stop while the Mac sleeps, so the loop re-reads the wall clock at least this often.
const GUARD_TICK: Duration = Duration::from_secs(60);
const LATE_AFTER_MS: i64 = 60_000;
const HOUR_MS: i64 = 60 * 60_000;
const MAX_PREVIEW: usize = 10;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Missed {
    #[default]
    Run,
    Within {
        hours: u32,
    },
    Skip,
}

impl Missed {
    fn kind(self, late_ms: i64) -> FireKind {
        if late_ms <= LATE_AFTER_MS {
            return FireKind::Run;
        }
        match self {
            Self::Run => FireKind::RunLate,
            Self::Within { hours } if late_ms <= i64::from(hours) * HOUR_MS => FireKind::RunLate,
            Self::Within { .. } | Self::Skip => FireKind::Missed,
        }
    }
}

#[derive(Clone, Debug, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
enum Clock {
    Schedule { repeat: Repeat },
    Once { at: i64 },
}

impl Clock {
    fn timing(&self) -> AppResult<Option<Timing>> {
        match self {
            Self::Schedule { repeat } => repeat.timing(),
            Self::Once { at } => Ok(Some(Timing::Once { at: *at })),
        }
    }
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct TimeTrigger {
    id: String,
    when: Clock,
    // Unix ms; due times at or before it are already handled (fired, skipped, or before the trigger was active).
    after: i64,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScheduleEntry {
    // An automation's id, or a bot's.
    id: String,
    enabled: bool,
    #[serde(default)]
    missed: Missed,
    times: Vec<TimeTrigger>,
}

struct Time {
    id: String,
    timing: Option<Timing>,
    after: i64,
}

struct Entry {
    id: String,
    enabled: bool,
    missed: Missed,
    times: Vec<Time>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum FireKind {
    Run,
    RunLate,
    Missed,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Fire {
    owner_id: String,
    trigger_id: String,
    due_at: i64,
    fired_at: i64,
    kind: FireKind,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncProblem {
    owner_id: String,
    trigger_id: String,
    message: String,
}

// The page's `after` can trail one this loop already advanced, so the later of the two wins.
fn merge_entries(
    current: &[Entry],
    incoming: Vec<ScheduleEntry>,
) -> (Vec<Entry>, Vec<SyncProblem>) {
    let mut problems = Vec::new();
    let entries = incoming
        .into_iter()
        .map(|entry| {
            let known = current.iter().find(|candidate| candidate.id == entry.id);
            let times = entry
                .times
                .into_iter()
                .map(|time| {
                    let known = known
                        .and_then(|known| known.times.iter().find(|known| known.id == time.id));
                    let timing = time.when.timing().unwrap_or_else(|error| {
                        problems.push(SyncProblem {
                            owner_id: entry.id.clone(),
                            trigger_id: time.id.clone(),
                            message: error.to_string(),
                        });
                        None
                    });
                    Time {
                        after: known.map_or(time.after, |known| known.after.max(time.after)),
                        id: time.id,
                        timing,
                    }
                })
                .collect();
            Entry {
                id: entry.id,
                enabled: entry.enabled,
                missed: entry.missed,
                times,
            }
        })
        .collect();
    (entries, problems)
}

// However many due times passed since `after` (app closed, Mac asleep), and however many triggers an automation has,
// it fires once: for the latest of them.
fn due_fires<Tz: TimeZone>(entries: &mut [Entry], now: &DateTime<Tz>, together: bool) -> Vec<Fire> {
    let now_ms = now.timestamp_millis();
    let mut fires = Vec::new();
    for entry in entries.iter_mut().filter(|entry| entry.enabled) {
        let mut due: Vec<(i64, String)> = Vec::new();
        for time in &mut entry.times {
            let latest = time
                .timing
                .as_ref()
                .and_then(|timing| timing.latest_until(now))
                .filter(|latest| *latest > time.after);
            if let Some(latest) = latest {
                time.after = now_ms;
                due.push((latest, time.id.clone()));
            }
        }
        if together {
            due = due
                .into_iter()
                .max_by_key(|(at, _)| *at)
                .into_iter()
                .collect();
        }
        fires.extend(due.into_iter().map(|(due_at, trigger_id)| Fire {
            owner_id: entry.id.clone(),
            trigger_id,
            due_at,
            fired_at: now_ms,
            kind: entry.missed.kind(now_ms - due_at),
        }));
    }
    fires
}

fn next_due<Tz: TimeZone>(entries: &[Entry], now: &DateTime<Tz>) -> Option<i64> {
    let now_ms = now.timestamp_millis();
    entries
        .iter()
        .filter(|entry| entry.enabled)
        .flat_map(|entry| &entry.times)
        .filter_map(|time| {
            let from = now
                .timezone()
                .timestamp_millis_opt(time.after.max(now_ms))
                .single()?;
            time.timing.as_ref()?.next_after(&from)
        })
        .min()
}

// Automations and bots' schedule triggers sync their own lists, so one never replaces the other's.
#[derive(Default)]
struct Lists {
    schedules: Vec<Entry>,
    bots: Vec<Entry>,
}

#[derive(Default)]
pub struct Scheduler {
    entries: Mutex<Lists>,
    changed: Notify,
}

struct Tick {
    schedules: Vec<Fire>,
    bots: Vec<Fire>,
    next: Option<i64>,
}

impl Scheduler {
    fn tick<Tz: TimeZone>(&self, now: &DateTime<Tz>) -> Option<Tick> {
        let mut lists = self.entries.lock().ok()?;
        Some(Tick {
            schedules: due_fires(&mut lists.schedules, now, true),
            bots: due_fires(&mut lists.bots, now, false),
            next: [next_due(&lists.schedules, now), next_due(&lists.bots, now)]
                .into_iter()
                .flatten()
                .min(),
        })
    }
}

fn poisoned<T>(_: T) -> AppError {
    AppError::msg("The scheduler is unavailable.")
}

pub fn start(app: &AppHandle) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move { run_loop(app).await });
}

fn send(app: &AppHandle, event: &str, fires: &[Fire]) {
    for fire in fires {
        if let Err(error) = app.emit(event, fire) {
            eprintln!("Could not send a due run to the window: {error}");
        }
    }
}

async fn run_loop(app: AppHandle) {
    let scheduler = app.state::<Scheduler>();
    loop {
        let now = Local::now();
        let Some(tick) = scheduler.tick(&now) else {
            eprintln!("The scheduler stopped: its state is poisoned");
            return;
        };
        send(&app, FIRED_EVENT, &tick.schedules);
        send(&app, TRIGGER_FIRED_EVENT, &tick.bots);
        // A few ms past the due time, so the wall clock has surely reached it when the loop wakes.
        let wait = tick.next.map_or(GUARD_TICK, |at| {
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
) -> AppResult<Vec<SyncProblem>> {
    let problems = {
        let mut lists = state.entries.lock().map_err(poisoned)?;
        let (merged, problems) = merge_entries(&lists.schedules, entries);
        lists.schedules = merged;
        problems
    };
    state.changed.notify_one();
    Ok(problems)
}

#[tauri::command]
pub async fn scheduler_sync_triggers(
    state: State<'_, Scheduler>,
    entries: Vec<ScheduleEntry>,
) -> AppResult<()> {
    {
        let mut lists = state.entries.lock().map_err(poisoned)?;
        lists.bots = merge_entries(&lists.bots, entries).0;
    }
    state.changed.notify_one();
    Ok(())
}

#[tauri::command]
pub async fn schedule_preview(repeat: Repeat, count: usize) -> AppResult<Vec<i64>> {
    Ok(repeat.timing()?.map_or_else(Vec::new, |timing| {
        timing.upcoming(&Local::now(), count.min(MAX_PREVIEW))
    }))
}

#[cfg(test)]
mod tests {
    use chrono::TimeDelta;
    use chrono_tz::Tz;

    use super::super::repeat::tests::local;
    use super::*;

    const DAILY_8: Repeat = Repeat::Daily { hour: 8, minute: 0 };

    fn time(id: &str, repeat: Repeat, after: DateTime<Tz>) -> TimeTrigger {
        TimeTrigger {
            id: id.into(),
            when: Clock::Schedule { repeat },
            after: after.timestamp_millis(),
        }
    }

    fn wire(times: Vec<TimeTrigger>) -> ScheduleEntry {
        ScheduleEntry {
            id: "s1".into(),
            enabled: true,
            missed: Missed::Run,
            times,
        }
    }

    fn entries(wire: ScheduleEntry) -> Vec<Entry> {
        merge_entries(&[], vec![wire]).0
    }

    fn daily(after: DateTime<Tz>) -> Vec<Entry> {
        entries(wire(vec![time("t1", DAILY_8, after)]))
    }

    #[test]
    fn a_due_run_fires_on_time_once() {
        let mut entries = daily(local(2026, 6, 9, 9, 0));
        let now = local(2026, 6, 10, 8, 0) + TimeDelta::milliseconds(300);
        let fires = due_fires(&mut entries, &now, true);
        assert_eq!(fires.len(), 1);
        assert_eq!(fires[0].kind, FireKind::Run);
        assert_eq!(fires[0].due_at, local(2026, 6, 10, 8, 0).timestamp_millis());
        assert!(due_fires(&mut entries, &(now + TimeDelta::seconds(30)), true).is_empty());
    }

    #[test]
    fn a_mac_asleep_across_several_due_times_fires_once_late() {
        let mut entries = daily(local(2026, 6, 6, 9, 0));
        let now = local(2026, 6, 10, 12, 0);
        let fires = due_fires(&mut entries, &now, true);
        assert_eq!(fires.len(), 1);
        assert_eq!(fires[0].kind, FireKind::RunLate);
        assert_eq!(fires[0].due_at, local(2026, 6, 10, 8, 0).timestamp_millis());
        assert!(due_fires(&mut entries, &now, true).is_empty());
        assert_eq!(
            next_due(&entries, &now),
            Some(local(2026, 6, 11, 8, 0).timestamp_millis())
        );
    }

    #[test]
    fn the_missed_policy_decides_about_a_late_run() {
        let late_by = |missed: Missed, hours: i64| {
            let mut entries = entries(ScheduleEntry {
                missed,
                ..wire(vec![time("t1", DAILY_8, local(2026, 6, 9, 9, 0))])
            });
            let now = local(2026, 6, 10, 8, 0) + TimeDelta::hours(hours);
            let fires = due_fires(&mut entries, &now, true);
            assert!(due_fires(&mut entries, &now, true).is_empty());
            fires[0].kind
        };
        let within = Missed::Within { hours: 2 };
        assert_eq!(late_by(Missed::Run, 20), FireKind::RunLate);
        assert_eq!(late_by(within, 2), FireKind::RunLate);
        assert_eq!(late_by(within, 3), FireKind::Missed);
        assert_eq!(late_by(within, 0), FireKind::Run);
        assert_eq!(late_by(Missed::Skip, 1), FireKind::Missed);
        assert_eq!(late_by(Missed::Skip, 0), FireKind::Run);
    }

    #[test]
    fn several_times_of_one_automation_fire_together_for_the_latest() {
        let times = || {
            wire(vec![
                time("t1", DAILY_8, local(2026, 6, 9, 9, 0)),
                time("t2", Repeat::Hourly { minute: 30 }, local(2026, 6, 9, 9, 0)),
            ])
        };
        let now = local(2026, 6, 10, 9, 0);
        let mut one = entries(times());
        let fires = due_fires(&mut one, &now, true);
        assert_eq!(fires.len(), 1);
        assert_eq!(fires[0].trigger_id, "t2");
        assert!(due_fires(&mut one, &now, true).is_empty());
        assert_eq!(due_fires(&mut entries(times()), &now, false).len(), 2);
    }

    #[test]
    fn a_once_trigger_fires_one_time() {
        let at = local(2026, 6, 10, 8, 0);
        let mut entries = entries(wire(vec![TimeTrigger {
            id: "t1".into(),
            when: Clock::Once {
                at: at.timestamp_millis(),
            },
            after: 0,
        }]));
        assert_eq!(
            next_due(&entries, &local(2026, 6, 9, 0, 0)),
            Some(at.timestamp_millis())
        );
        assert!(due_fires(&mut entries, &local(2026, 6, 10, 7, 59), true).is_empty());
        assert_eq!(due_fires(&mut entries, &at, true).len(), 1);
        assert!(due_fires(&mut entries, &local(2026, 6, 11, 8, 0), true).is_empty());
        assert_eq!(next_due(&entries, &at), None);
    }

    #[test]
    fn paused_and_manual_schedules_never_fire() {
        let start = local(2026, 6, 1, 0, 0);
        let mut entries = merge_entries(
            &[],
            vec![
                ScheduleEntry {
                    enabled: false,
                    ..wire(vec![time("t1", DAILY_8, start)])
                },
                wire(vec![time("t2", Repeat::Manual, start)]),
                wire(vec![]),
            ],
        )
        .0;
        let now = local(2026, 6, 10, 12, 0);
        assert!(due_fires(&mut entries, &now, true).is_empty());
        assert_eq!(next_due(&entries, &now), None);
    }

    #[test]
    fn a_new_schedule_does_not_fire_for_times_before_it_existed() {
        let mut entries = daily(local(2026, 6, 10, 9, 0));
        assert!(due_fires(&mut entries, &local(2026, 6, 10, 9, 30), true).is_empty());
    }

    #[test]
    fn sync_keeps_the_later_after_and_reports_a_broken_pattern() {
        let with = |after| ScheduleEntry {
            times: vec![TimeTrigger {
                id: "t1".into(),
                when: Clock::Schedule { repeat: DAILY_8 },
                after,
            }],
            ..wire(vec![])
        };
        let current = entries(with(500));
        let after = |incoming| merge_entries(&current, incoming).0[0].times[0].after;
        assert_eq!(after(vec![with(100)]), 500);
        assert_eq!(after(vec![with(900)]), 900);
        assert!(merge_entries(&current, vec![]).0.is_empty());

        let broken = wire(vec![
            time(
                "bad",
                Repeat::Custom {
                    cron: "61 * * * *".into(),
                },
                local(2026, 6, 1, 0, 0),
            ),
            time("good", DAILY_8, local(2026, 6, 1, 0, 0)),
        ]);
        let (_, problems) = merge_entries(&[], vec![broken]);
        assert_eq!(problems.len(), 1);
        assert_eq!(problems[0].trigger_id, "bad");
    }

    #[test]
    fn entries_and_fires_use_the_wire_format() {
        let entry: ScheduleEntry = serde_json::from_value(serde_json::json!({
            "id": "s1",
            "enabled": true,
            "missed": { "type": "within", "hours": 3 },
            "times": [
                { "id": "t1", "when": { "type": "once", "at": 5 }, "after": 0 },
                { "id": "t2", "when": { "type": "schedule", "repeat": { "type": "manual" } }, "after": 0 }
            ]
        }))
        .unwrap();
        assert_eq!(entry.missed, Missed::Within { hours: 3 });
        assert_eq!(entry.times.len(), 2);
        let fire = Fire {
            owner_id: "s1".into(),
            trigger_id: "t1".into(),
            due_at: 1,
            fired_at: 2,
            kind: FireKind::RunLate,
        };
        assert_eq!(
            serde_json::to_string(&fire).unwrap(),
            r#"{"ownerId":"s1","triggerId":"t1","dueAt":1,"firedAt":2,"kind":"runLate"}"#
        );
    }

    #[test]
    fn schedules_and_bots_sync_without_replacing_each_other() {
        let scheduler = Scheduler::default();
        let after = local(2026, 6, 9, 9, 0);
        {
            let mut lists = scheduler.entries.lock().unwrap();
            lists.schedules = daily(after);
            lists.bots = entries(ScheduleEntry {
                id: "b1".into(),
                ..wire(vec![time("t9", DAILY_8, after)])
            });
        }
        let tick = scheduler.tick(&local(2026, 6, 10, 8, 0)).unwrap();
        assert_eq!(tick.schedules[0].owner_id, "s1");
        assert_eq!(tick.bots[0].trigger_id, "t9");
        assert_eq!(tick.next, Some(local(2026, 6, 11, 8, 0).timestamp_millis()));
    }
}
