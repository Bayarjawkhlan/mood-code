use std::collections::{HashMap, HashSet};
use std::path::PathBuf;

use chrono::{DateTime, Duration, Local, NaiveDate, TimeZone, Timelike};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, State};

use crate::agents::AgentKind;
use crate::error::{AppError, AppResult, blocking};
use crate::providers::{Instance, Providers, accounts};

use super::prices::{Cost, price};
use super::scan::{self, Format, Index, Source, Tokens, UsageLogs};

const HOUR_MS: i64 = 60 * 60 * 1000;

#[derive(Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
pub enum Range {
    #[serde(rename = "24h")]
    Day,
    #[serde(rename = "7d")]
    Week,
    #[serde(rename = "30d")]
    Month,
    #[serde(rename = "90d")]
    Quarter,
}

impl Range {
    fn days(self) -> i64 {
        match self {
            Self::Day => 1,
            Self::Week => 7,
            Self::Month => 30,
            Self::Quarter => 90,
        }
    }
}

#[derive(Serialize, Default, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Totals {
    tokens: Tokens,
    // Only the priced tokens; `unpriced` counts the processed tokens of models with no price.
    cost: Cost,
    unpriced: u64,
    sessions: usize,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ProviderTotal {
    provider: AgentKind,
    #[serde(flatten)]
    totals: Totals,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ModelTotal {
    provider: AgentKind,
    model: String,
    #[serde(flatten)]
    totals: Totals,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Bucket {
    // Unix milliseconds of the bucket's local start.
    start: i64,
    #[serde(flatten)]
    totals: Totals,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Dashboard {
    // Providers with any usage in the last 90 days, for the filter; the others have no readable logs.
    providers: Vec<AgentKind>,
    hourly: bool,
    total: Totals,
    by_provider: Vec<ProviderTotal>,
    series: Vec<Bucket>,
    days: Vec<Bucket>,
    models: Vec<ModelTotal>,
    scanned_at: i64,
}

#[derive(Default)]
struct Acc<'a> {
    tokens: Tokens,
    cost: Cost,
    unpriced: u64,
    sessions: HashSet<(AgentKind, &'a str)>,
}

impl<'a> Acc<'a> {
    fn add(&mut self, provider: AgentKind, session: &'a str, tokens: &Tokens, cost: Option<&Cost>) {
        self.tokens.add(tokens);
        match cost {
            Some(cost) => self.cost.add(cost),
            None => self.unpriced += tokens.processed(),
        }
        self.sessions.insert((provider, session));
    }

    fn totals(self) -> Totals {
        Totals {
            tokens: self.tokens,
            cost: self.cost,
            unpriced: self.unpriced,
            sessions: self.sessions.len(),
        }
    }
}

struct Layout {
    start: i64,
    first_day: NaiveDate,
    series: Vec<i64>,
    days: Vec<i64>,
}

fn local_midnight<Tz: TimeZone>(zone: &Tz, date: NaiveDate) -> i64 {
    let midnight = date.and_hms_opt(0, 0, 0).unwrap_or_default();
    zone.from_local_datetime(&midnight).earliest().map_or_else(
        || midnight.and_utc().timestamp_millis(),
        |time| time.timestamp_millis(),
    )
}

fn date_of<Tz: TimeZone>(zone: &Tz, at: i64) -> Option<NaiveDate> {
    DateTime::from_timestamp_millis(at).map(|time| time.with_timezone(zone).date_naive())
}

fn layout<Tz: TimeZone>(range: Range, now: &DateTime<Tz>) -> Layout {
    let zone = now.timezone();
    let today = now.date_naive();
    if range == Range::Day {
        let hour = now.timestamp_millis()
            - i64::from(now.minute()) * 60_000
            - i64::from(now.second()) * 1000
            - i64::from(now.timestamp_subsec_millis());
        let start = hour - 23 * HOUR_MS;
        let first_day = date_of(&zone, start).unwrap_or(today);
        let day_count = (today - first_day).num_days() + 1;
        return Layout {
            start,
            first_day,
            series: (0..24).map(|index| start + index * HOUR_MS).collect(),
            days: (0..day_count)
                .map(|offset| local_midnight(&zone, first_day + Duration::days(offset)))
                .collect(),
        };
    }
    let first_day = today - Duration::days(range.days() - 1);
    let days: Vec<i64> = (0..range.days())
        .map(|offset| local_midnight(&zone, first_day + Duration::days(offset)))
        .collect();
    Layout {
        start: days[0],
        first_day,
        series: days.clone(),
        days,
    }
}

pub fn aggregate<'a, Tz: TimeZone>(
    index: &'a Index,
    range: Range,
    filter: Option<AgentKind>,
    now: &DateTime<Tz>,
    scanned_at: i64,
) -> Dashboard {
    let zone = now.timezone();
    let layout = layout(range, now);
    let hourly = range == Range::Day;
    let end = now.timestamp_millis();

    let mut seen = HashSet::new();
    let mut providers = HashSet::new();
    let mut total: Acc<'a> = Acc::default();
    let mut by_provider: HashMap<AgentKind, Acc<'a>> = HashMap::new();
    let mut by_model: HashMap<(AgentKind, &'a str), Acc<'a>> = HashMap::new();
    let mut series: Vec<Acc<'a>> = layout.series.iter().map(|_| Acc::default()).collect();
    let mut days: Vec<Acc<'a>> = layout.days.iter().map(|_| Acc::default()).collect();

    for entry in index.files.values() {
        let provider = entry.provider();
        for record in entry.records() {
            if record.key.is_some_and(|key| !seen.insert(key)) {
                continue;
            }
            providers.insert(provider);
            if filter.is_some_and(|only| only != provider)
                || record.at < layout.start
                || record.at > end
            {
                continue;
            }
            let cost = price(record.model).map(|price| price.cost(&record.tokens));
            let add = |acc: &mut Acc<'a>| {
                acc.add(provider, record.session, &record.tokens, cost.as_ref());
            };
            add(&mut total);
            add(by_provider.entry(provider).or_default());
            add(by_model.entry((provider, record.model)).or_default());
            let day = date_of(&zone, record.at)
                .and_then(|date| usize::try_from((date - layout.first_day).num_days()).ok());
            let slot = if hourly {
                usize::try_from((record.at - layout.start) / HOUR_MS).ok()
            } else {
                day
            };
            if let Some(acc) = slot.and_then(|slot| series.get_mut(slot)) {
                add(acc);
            }
            if let Some(acc) = day.and_then(|day| days.get_mut(day)) {
                add(acc);
            }
        }
    }

    let mut providers: Vec<AgentKind> = providers.into_iter().collect();
    providers.sort_by_key(|kind| AgentKind::ALL.iter().position(|known| known == kind));
    let mut by_provider: Vec<ProviderTotal> = by_provider
        .into_iter()
        .map(|(provider, acc)| ProviderTotal {
            provider,
            totals: acc.totals(),
        })
        .collect();
    by_provider.sort_by(|a, b| rank(&b.totals).total_cmp(&rank(&a.totals)));
    let mut models: Vec<ModelTotal> = by_model
        .into_iter()
        .map(|((provider, model), acc)| ModelTotal {
            provider,
            model: model.to_string(),
            totals: acc.totals(),
        })
        .collect();
    models.sort_by(|a, b| {
        rank(&b.totals)
            .total_cmp(&rank(&a.totals))
            .then_with(|| a.model.cmp(&b.model))
    });
    let buckets = |starts: Vec<i64>, accs: Vec<Acc>| -> Vec<Bucket> {
        starts
            .into_iter()
            .zip(accs)
            .map(|(start, acc)| Bucket {
                start,
                totals: acc.totals(),
            })
            .collect()
    };
    Dashboard {
        providers,
        hourly,
        total: total.totals(),
        by_provider,
        series: buckets(layout.series, series),
        days: buckets(layout.days, days),
        models,
        scanned_at,
    }
}

// Cost first; tokens break ties and order the rows that have no price.
fn rank(totals: &Totals) -> f64 {
    totals.cost.total() * 1e12 + totals.tokens.processed() as f64
}

fn sources(instances: &[Instance]) -> Vec<Source> {
    let mut folders: Vec<(AgentKind, Option<String>)> =
        AgentKind::ALL.iter().map(|kind| (*kind, None)).collect();
    folders.extend(
        instances
            .iter()
            .filter(|instance| instance.config_dir.is_some())
            .map(|instance| (instance.kind, instance.config_dir.clone())),
    );
    let mut sources = Vec::new();
    for (kind, dir) in folders {
        let Ok(root) = accounts::config_path(kind, dir.as_deref()) else {
            continue;
        };
        let mut add = |format: Format, path: PathBuf| sources.push(Source { format, path });
        match kind {
            AgentKind::Claude => {
                add(Format::Claude, root.join("projects"));
                if dir.is_none()
                    && let Some(home) = accounts::home()
                {
                    add(Format::Claude, home.join(".config/claude/projects"));
                }
            }
            AgentKind::Codex => {
                add(Format::Codex, root.join("sessions"));
                add(Format::Codex, root.join("archived_sessions"));
            }
            AgentKind::Gemini => add(Format::Gemini, root.join(".gemini/tmp")),
            AgentKind::OpenCode => {
                let data = match dir {
                    Some(dir) => Some(PathBuf::from(dir).join("data")),
                    None => std::env::var_os("XDG_DATA_HOME")
                        .map(PathBuf::from)
                        .or_else(|| accounts::home().map(|home| home.join(".local/share"))),
                };
                if let Some(data) = data {
                    add(Format::OpenCode, data.join("opencode/opencode.db"));
                }
            }
            // Muse Code's session logs record zero tokens for every model call, so there is nothing to count. The
            // later ACP agents keep no logs Mood Code reads. Ollama's threads are Claude Code transcripts of free
            // local models, often in the Claude instance's own folder, so counting them would only double them.
            AgentKind::Muse
            | AgentKind::Ollama
            | AgentKind::Cursor
            | AgentKind::Qwen
            | AgentKind::Minimax
            | AgentKind::Grok
            | AgentKind::Kiro
            | AgentKind::Kimi
            | AgentKind::Cline
            | AgentKind::Pi
            | AgentKind::Custom => {}
        }
    }
    sources.dedup();
    sources
}

#[tauri::command]
pub async fn usage_dashboard(
    app: AppHandle,
    logs: State<'_, UsageLogs>,
    providers: State<'_, Providers>,
    range: Range,
    provider: Option<AgentKind>,
    refresh: bool,
) -> AppResult<Dashboard> {
    let data_dir = crate::app::store::data_dir(&app)?;
    let sources = sources(&providers.list()?);
    let logs = logs.inner().clone();
    blocking(move || {
        let mut loaded = logs
            .0
            .lock()
            .map_err(|error| AppError::msg(error.to_string()))?;
        let now = Local::now();
        if refresh || loaded.is_none() {
            let index = loaded.get_or_insert_with(|| scan::load(&data_dir));
            let scanned = scan::refresh(index, &sources, now.timestamp_millis());
            index.scanned_at = now.timestamp_millis();
            if scanned.changed
                && let Err(error) = scan::save(&data_dir, index)
            {
                eprintln!("Could not save the usage cache: {error}");
            }
        }
        let index = loaded
            .as_ref()
            .ok_or_else(|| AppError::msg("The usage logs were not read"))?;
        Ok(aggregate(index, range, provider, &now, index.scanned_at))
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::FixedOffset;

    use crate::providers::usage::scan::{FileEntry, Record};

    fn zone() -> FixedOffset {
        FixedOffset::east_opt(8 * 3600).expect("offset")
    }

    fn at(text: &str) -> i64 {
        scan::parse_time(text).expect("time")
    }

    fn record(time: &str, model: &str, session: &str, key: u64, output: u64) -> Record {
        Record {
            at: at(time),
            model: model.into(),
            session: session.into(),
            key: Some(key),
            tokens: Tokens {
                input: 1_000,
                cache_write: 0,
                cache_write_1h: 0,
                cache_read: 1_000_000,
                output,
            },
        }
    }

    fn index(files: Vec<(&str, Format, Vec<Record>)>) -> Index {
        let mut index = Index::default();
        for (path, format, records) in files {
            index
                .files
                .insert(PathBuf::from(path), FileEntry::for_test(format, records));
        }
        index
    }

    fn now() -> DateTime<FixedOffset> {
        zone()
            .with_ymd_and_hms(2026, 12, 8, 15, 30, 0)
            .single()
            .expect("now")
    }

    fn sample() -> Index {
        index(vec![
            (
                "/a/claude-1.jsonl",
                Format::Claude,
                vec![
                    record(
                        "2026-12-08T06:00:00Z",
                        "claude-opus-5-5",
                        "s1",
                        1,
                        1_000_000,
                    ),
                    record("2026-12-01T06:00:00Z", "claude-opus-5-5", "s1", 2, 0),
                ],
            ),
            (
                "/a/claude-2.jsonl",
                Format::Claude,
                // A resumed session repeats message 1; it counts once.
                vec![
                    record(
                        "2026-12-08T06:00:00Z",
                        "claude-opus-5-5",
                        "s2",
                        1,
                        1_000_000,
                    ),
                    record("2026-12-08T07:10:00Z", "claude-sonnet-5-5", "s2", 3, 0),
                ],
            ),
            (
                "/b/codex.jsonl",
                Format::Codex,
                vec![
                    record("2026-12-07T23:00:00Z", "gpt-6-luna", "c1", 4, 0),
                    record("2026-12-08T01:00:00Z", "mystery-model", "c1", 5, 0),
                ],
            ),
            (
                "/b/old.jsonl",
                Format::Gemini,
                vec![record(
                    "2026-08-01T00:00:00Z",
                    "gemini-3.5-flash",
                    "g",
                    6,
                    0,
                )],
            ),
        ])
    }

    #[test]
    fn counts_each_message_once_and_prices_it() {
        let dashboard = aggregate(&sample(), Range::Month, None, &now(), 0);
        let opus = dashboard
            .models
            .iter()
            .find(|model| model.model == "claude-opus-5-5")
            .expect("opus");
        // Two messages: one with 1M output; each with 1K input and 1M cache reads.
        assert_eq!(opus.totals.tokens.output, 1_000_000);
        assert_eq!(opus.totals.sessions, 1);
        assert!((opus.totals.cost.total() - (20.0 + 2.0 * (0.004 + 0.2))).abs() < 1e-9);
        assert!((opus.totals.cost.savings - 2.0 * 3.8).abs() < 1e-9);
        assert_eq!(dashboard.total.sessions, 3);
        assert_eq!(dashboard.total.unpriced, 1_001_000);
        assert_eq!(dashboard.models[0].model, "claude-opus-5-5");
    }

    #[test]
    fn the_filter_lists_providers_with_logs_and_narrows_the_totals() {
        let dashboard = aggregate(&sample(), Range::Month, Some(AgentKind::Codex), &now(), 0);
        assert_eq!(
            dashboard.providers,
            vec![AgentKind::Claude, AgentKind::Codex, AgentKind::Gemini]
        );
        assert_eq!(dashboard.by_provider.len(), 1);
        assert_eq!(dashboard.total.sessions, 1);
        assert_eq!(dashboard.models.len(), 2);
    }

    #[test]
    fn days_follow_the_local_calendar() {
        let dashboard = aggregate(&sample(), Range::Week, None, &now(), 0);
        assert_eq!(dashboard.series.len(), 7);
        assert_eq!(dashboard.series[0].start, at("2026-12-02T00:00:00+08:00"));
        // 2026-12-07T23:00Z is already Dec 8 at +08:00.
        let today = &dashboard.series[6];
        assert_eq!(today.start, at("2026-12-08T00:00:00+08:00"));
        assert_eq!(today.totals.sessions, 3);
        // Dec 1 06:00Z is Dec 1 in the zone, before the week starts.
        assert_eq!(dashboard.total.tokens.output, 1_000_000);
    }

    #[test]
    fn the_past_day_is_split_by_hour() {
        let dashboard = aggregate(&sample(), Range::Day, None, &now(), 0);
        assert!(dashboard.hourly);
        assert_eq!(dashboard.series.len(), 24);
        assert_eq!(dashboard.series[23].start, at("2026-12-08T15:00:00+08:00"));
        assert_eq!(dashboard.series[0].start, at("2026-12-07T16:00:00+08:00"));
        let at_two = dashboard
            .series
            .iter()
            .find(|bucket| bucket.start == at("2026-12-08T14:00:00+08:00"))
            .expect("14:00");
        assert_eq!(at_two.totals.tokens.output, 1_000_000);
        assert_eq!(dashboard.days.len(), 2);
    }

    #[test]
    fn a_range_with_no_usage_is_all_zero() {
        let dashboard = aggregate(&Index::default(), Range::Quarter, None, &now(), 0);
        assert!(dashboard.providers.is_empty());
        assert_eq!(dashboard.series.len(), 90);
        assert_eq!(dashboard.total, Totals::default());
    }

    #[test]
    fn the_range_names_match_the_frontend() {
        let ranges: Vec<Range> =
            serde_json::from_str(r#"["24h","7d","30d","90d"]"#).expect("ranges");
        assert_eq!(
            ranges,
            vec![Range::Day, Range::Week, Range::Month, Range::Quarter]
        );
    }

    #[test]
    fn every_account_folder_is_a_source() {
        let instance = |kind: AgentKind, dir: &str| Instance {
            id: format!("{}:{dir}", kind.id()),
            kind,
            display_name: String::new(),
            color: None,
            enabled: true,
            binary_path: None,
            config_dir: Some(dir.into()),
            launch_args: Vec::new(),
            env: Vec::new(),
            models: Default::default(),
            usage_access: true,
            icon: None,
            base_url: None,
        };
        let found = sources(&[
            instance(AgentKind::Claude, "/work/claude"),
            instance(AgentKind::Codex, "/work/codex"),
            instance(AgentKind::OpenCode, "/work/opencode"),
        ]);
        let paths: Vec<String> = found
            .iter()
            .map(|source| source.path.to_string_lossy().into_owned())
            .collect();
        assert!(paths.contains(&"/work/claude/projects".to_string()));
        assert!(paths.contains(&"/work/codex/sessions".to_string()));
        assert!(paths.contains(&"/work/codex/archived_sessions".to_string()));
        assert!(paths.contains(&"/work/opencode/data/opencode/opencode.db".to_string()));
        assert!(found.iter().all(
            |source| source.format != Format::OpenCode || source.path.ends_with("opencode.db")
        ));
    }
}
