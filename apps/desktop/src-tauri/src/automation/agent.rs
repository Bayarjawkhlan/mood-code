use std::sync::Mutex;

use chrono::{Local, NaiveDateTime, TimeZone};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::State;

use super::github::events::{GithubEvent, repo_of};
use super::github::filters::Filter;
use super::repeat::Repeat;
use crate::agents::Access;
use crate::error::{AppError, AppResult};

pub const NAME_MAX_CHARS: usize = 60;
pub const DESCRIPTION_MAX_CHARS: usize = 200;
pub const INSTRUCTIONS_MAX_CHARS: usize = 20_000;
const CHECK_MAX_CHARS: usize = 2_000;
const TRIGGERS_MAX: usize = 10;
const REPOS_MAX: usize = 20;
const FILTERS_MAX: usize = 10;
const RETRIES_MAX: u8 = 3;
const LIMIT_MINUTES: std::ops::RangeInclusive<u32> = 5..=360;
const PROPOSALS_KEPT: usize = 50;

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum AfterOutcome {
    Finished,
    Succeeded,
    Failed,
}

// What starts an automation, as the page stores it.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum When {
    Schedule {
        repeat: Repeat,
    },
    Once {
        at: i64,
    },
    Github {
        event: GithubEvent,
        repos: Vec<String>,
        filters: Vec<Filter>,
    },
    WebCall,
    After {
        schedule_id: String,
        outcome: AfterOutcome,
    },
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Workspace {
    None,
    Checkout,
    Worktree,
}

// One trigger as an agent writes it. A field the app does not know is refused, so nothing goes unseen on the card.
#[derive(Deserialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
enum TriggerArgs {
    Schedule {
        every: Every,
        #[serde(default)]
        interval: Option<u32>,
        #[serde(default)]
        hour: Option<u8>,
        #[serde(default)]
        minute: Option<u8>,
        #[serde(default)]
        weekdays: Option<Vec<u8>>,
        #[serde(default)]
        day: Option<u8>,
        #[serde(default)]
        cron: Option<String>,
    },
    Once {
        at: String,
    },
    Github {
        event: GithubEvent,
        repos: Vec<String>,
        #[serde(default)]
        filters: Vec<Filter>,
    },
    WebCall {},
    After {
        automation_id: String,
        outcome: AfterOutcome,
    },
}

#[derive(Deserialize, Clone, Copy)]
#[serde(rename_all = "camelCase")]
pub enum Every {
    Minutes,
    Hour,
    Day,
    Weekday,
    Week,
    Month,
    Cron,
}

// How often, in the words both the automation tools and a bot's trigger tools use.
pub struct RepeatArgs {
    pub every: Every,
    pub interval: Option<u32>,
    pub hour: Option<u8>,
    pub minute: Option<u8>,
    pub weekdays: Option<Vec<u8>>,
    pub day: Option<u8>,
    pub cron: Option<String>,
}

pub fn repeat_of(args: RepeatArgs) -> AppResult<Repeat> {
    let RepeatArgs {
        every,
        interval,
        hour,
        minute,
        weekdays,
        day,
        cron,
    } = args;
    let minute = minute.unwrap_or(0);
    let at_hour = || hour.ok_or_else(|| AppError::msg("Say the hour (0-23) for this schedule"));
    let repeat = match every {
        Every::Minutes => Repeat::Minutes {
            every: interval.ok_or_else(|| AppError::msg("Say the interval in minutes"))?,
        },
        Every::Hour => Repeat::Hourly { minute },
        Every::Day => Repeat::Daily {
            hour: at_hour()?,
            minute,
        },
        Every::Weekday => Repeat::Weekdays {
            hour: at_hour()?,
            minute,
        },
        Every::Week => {
            let mut weekdays = weekdays.unwrap_or_default();
            weekdays.sort_unstable();
            weekdays.dedup();
            Repeat::Weekly {
                weekdays,
                hour: at_hour()?,
                minute,
            }
        }
        Every::Month => Repeat::Monthly {
            day: day.ok_or_else(|| AppError::msg("Say the day of the month (1-31)"))?,
            hour: at_hour()?,
            minute,
        },
        Every::Cron => Repeat::Custom {
            cron: cron.ok_or_else(|| AppError::msg("Give the cron pattern"))?,
        },
    };
    repeat.timing()?;
    Ok(repeat)
}

fn checked_when(args: TriggerArgs, now: i64) -> AppResult<When> {
    Ok(match args {
        TriggerArgs::Schedule {
            every,
            interval,
            hour,
            minute,
            weekdays,
            day,
            cron,
        } => {
            let repeat = repeat_of(RepeatArgs {
                every,
                interval,
                hour,
                minute,
                weekdays,
                day,
                cron,
            })?;
            When::Schedule { repeat }
        }
        TriggerArgs::Once { at } => {
            let text = at.trim();
            let local = ["%Y-%m-%dT%H:%M", "%Y-%m-%dT%H:%M:%S", "%Y-%m-%d %H:%M"]
                .iter()
                .find_map(|format| NaiveDateTime::parse_from_str(text, format).ok())
                .and_then(|naive| Local.from_local_datetime(&naive).earliest())
                .ok_or_else(|| {
                    AppError::msg("Write the time as this Mac's local time, like 2027-01-31T09:00")
                })?
                .timestamp_millis();
            if local <= now {
                return Err(AppError::msg("That time has already passed"));
            }
            When::Once { at: local }
        }
        TriggerArgs::Github {
            event,
            repos,
            filters,
        } => {
            if event == GithubEvent::Mentioned {
                return Err(AppError::msg("Automations cannot start from a mention"));
            }
            if repos.is_empty() || repos.len() > REPOS_MAX || filters.len() > FILTERS_MAX {
                return Err(AppError::msg(format!(
                    "Give 1 to {REPOS_MAX} repositories as owner/name and at most {FILTERS_MAX} filters"
                )));
            }
            When::Github {
                event,
                repos: repos
                    .iter()
                    .map(|repo| repo_of(repo))
                    .collect::<AppResult<_>>()?,
                filters,
            }
        }
        TriggerArgs::WebCall {} => When::WebCall,
        TriggerArgs::After {
            automation_id,
            outcome,
        } => When::After {
            schedule_id: automation_id,
            outcome,
        },
    })
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct FieldArgs {
    // Only for an update; a create refuses it.
    #[serde(default)]
    automation_id: Option<String>,
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    description: Option<String>,
    #[serde(default)]
    instructions: Option<String>,
    #[serde(default)]
    triggers: Option<Vec<TriggerArgs>>,
    #[serde(default)]
    folder: Option<String>,
    #[serde(default)]
    workspace: Option<Workspace>,
    #[serde(default)]
    access: Option<Access>,
    #[serde(default)]
    check_command: Option<String>,
    #[serde(default)]
    retries: Option<u8>,
    #[serde(default)]
    time_limit_minutes: Option<u32>,
    #[serde(default)]
    enabled: Option<bool>,
}

// What a change sets; a field left out stays as it is.
#[derive(Serialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Fields {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub instructions: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub triggers: Option<Vec<When>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub folder: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub workspace: Option<Workspace>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub access: Option<Access>,
    // Empty clears it.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub check_command: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub retries: Option<u8>,
    // Zero means no limit.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub time_limit_minutes: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub enabled: Option<bool>,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Change {
    Create { fields: Fields },
    Update { schedule_id: String, fields: Fields },
    Delete { schedule_id: String },
    Run { schedule_id: String },
}

fn text(raw: Option<String>, name: &str, max: usize) -> AppResult<Option<String>> {
    let text = raw.map(|text| text.trim().to_string());
    if text.as_ref().is_some_and(|text| text.chars().count() > max) {
        return Err(AppError::msg(format!(
            "{name} can have at most {max} characters"
        )));
    }
    Ok(text)
}

fn one_line(raw: Option<String>) -> Option<String> {
    raw.map(|text| text.split_whitespace().collect::<Vec<_>>().join(" "))
}

fn fields(args: FieldArgs, now: i64) -> AppResult<Fields> {
    let triggers = args
        .triggers
        .map(|triggers| {
            if triggers.len() > TRIGGERS_MAX {
                return Err(AppError::msg(format!(
                    "An automation can have at most {TRIGGERS_MAX} triggers"
                )));
            }
            triggers
                .into_iter()
                .map(|trigger| checked_when(trigger, now))
                .collect::<AppResult<Vec<_>>>()
        })
        .transpose()?;
    if args.retries.is_some_and(|retries| retries > RETRIES_MAX) {
        return Err(AppError::msg("retries can be 0 to 3"));
    }
    if args
        .time_limit_minutes
        .is_some_and(|minutes| minutes != 0 && !LIMIT_MINUTES.contains(&minutes))
    {
        return Err(AppError::msg(
            "timeLimitMinutes can be 0 for none, or 5 to 360",
        ));
    }
    let name = text(one_line(args.name), "The name", NAME_MAX_CHARS)?;
    let instructions = text(
        args.instructions,
        "The instructions",
        INSTRUCTIONS_MAX_CHARS,
    )?;
    if [&name, &instructions]
        .into_iter()
        .any(|text| text.as_deref() == Some(""))
    {
        return Err(AppError::msg(
            "The name and the instructions cannot be empty",
        ));
    }
    let check_command = text(args.check_command, "checkCommand", CHECK_MAX_CHARS)?;
    Ok(Fields {
        name,
        description: text(
            one_line(args.description),
            "The description",
            DESCRIPTION_MAX_CHARS,
        )?,
        instructions,
        triggers,
        folder: args.folder.map(|folder| folder.trim().to_string()),
        workspace: args.workspace,
        access: args.access,
        check_command,
        retries: args.retries,
        time_limit_minutes: args.time_limit_minutes,
        enabled: args.enabled,
    })
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct IdArgs {
    automation_id: String,
}

fn read<T: for<'de> Deserialize<'de>>(args: &Value) -> AppResult<T> {
    serde_json::from_value(args.clone())
        .map_err(|error| AppError::msg(format!("Those arguments do not fit: {error}")))
}

pub fn parse(tool: &str, args: &Value, now: i64) -> AppResult<Change> {
    match tool {
        "automation_create" => {
            let args: FieldArgs = read(args)?;
            if args.automation_id.is_some() {
                return Err(AppError::msg(
                    "A new automation has no automationId; use automation_update to change one",
                ));
            }
            let fields = fields(args, now)?;
            if fields.name.is_none() || fields.instructions.is_none() || fields.triggers.is_none() {
                return Err(AppError::msg(
                    "A new automation needs a name, instructions and triggers",
                ));
            }
            Ok(Change::Create { fields })
        }
        "automation_update" => {
            let mut args: FieldArgs = read(args)?;
            let schedule_id = args
                .automation_id
                .take()
                .ok_or_else(|| AppError::msg("Say which automation, by automationId"))?;
            let fields = fields(args, now)?;
            if fields == Fields::default() {
                return Err(AppError::msg("Say what to change"));
            }
            Ok(Change::Update {
                schedule_id,
                fields,
            })
        }
        "automation_delete" => Ok(Change::Delete {
            schedule_id: read::<IdArgs>(args)?.automation_id,
        }),
        "automation_run" => Ok(Change::Run {
            schedule_id: read::<IdArgs>(args)?.automation_id,
        }),
        _ => Err(AppError::msg(format!("Unknown tool {tool}"))),
    }
}

// `own` is the automation the calling thread is a run of, or works for as a sub-thread.
pub fn in_scope(change: &Change, own: Option<&str>) -> AppResult<()> {
    let Some(own) = own else { return Ok(()) };
    match change {
        Change::Create { .. } => Err(AppError::msg(
            "A run of an automation cannot create another automation",
        )),
        Change::Run { .. } => Err(AppError::msg("A run of an automation cannot start one")),
        Change::Update { schedule_id, .. } | Change::Delete { schedule_id }
            if schedule_id != own =>
        {
            Err(AppError::msg(
                "A run of an automation can only change its own automation",
            ))
        }
        Change::Update { .. } | Change::Delete { .. } => Ok(()),
    }
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Proposal {
    id: String,
    change: Change,
}

// What agents asked for and the user has not answered. The page shows a card and gets the change back only for a yes,
// so what is done is exactly what was checked and shown, once.
#[derive(Default)]
pub struct Proposals(Mutex<Vec<Proposal>>);

impl Proposals {
    fn with<T>(&self, task: impl FnOnce(&mut Vec<Proposal>) -> T) -> AppResult<T> {
        self.0
            .lock()
            .map(|mut list| task(&mut list))
            .map_err(|_| AppError::msg("The proposals are unavailable"))
    }

    fn add(&self, change: Change) -> AppResult<Proposal> {
        let proposal = Proposal {
            id: uuid::Uuid::new_v4().to_string(),
            change,
        };
        let kept = proposal.clone();
        self.with(|list| {
            if list.len() >= PROPOSALS_KEPT {
                list.remove(0);
            }
            list.push(kept);
        })?;
        Ok(proposal)
    }

    fn answer(&self, id: &str, allow: bool) -> AppResult<Option<Change>> {
        let taken = self.with(|list| {
            let at = list.iter().position(|proposal| proposal.id == id)?;
            Some(list.remove(at).change)
        })?;
        match taken {
            Some(change) => Ok(allow.then_some(change)),
            None if allow => Err(AppError::msg("This request is no longer waiting")),
            None => Ok(None),
        }
    }
}

#[tauri::command]
pub async fn automation_propose(
    proposals: State<'_, Proposals>,
    tool: String,
    args: Value,
    own: Option<String>,
) -> AppResult<Proposal> {
    let change = parse(&tool, &args, chrono::Utc::now().timestamp_millis())?;
    in_scope(&change, own.as_deref())?;
    proposals.add(change)
}

#[tauri::command]
pub async fn automation_proposal_answer(
    proposals: State<'_, Proposals>,
    proposal_id: String,
    allow: bool,
) -> AppResult<Option<Change>> {
    proposals.answer(&proposal_id, allow)
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    const NOW: i64 = 1_800_000_000_000;

    fn create(extra: Value) -> AppResult<Change> {
        let mut args = json!({
            "name": " Nightly  tests ",
            "instructions": "Run the tests.",
            "triggers": [{ "type": "schedule", "every": "weekday", "hour": 9 }]
        });
        for (key, value) in extra.as_object().unwrap() {
            args[key] = value.clone();
        }
        parse("automation_create", &args, NOW)
    }

    #[test]
    fn a_creation_becomes_a_checked_change() {
        let Change::Create { fields } = create(json!({ "access": "supervised" })).unwrap() else {
            panic!("expected a creation");
        };
        assert_eq!(fields.name.as_deref(), Some("Nightly tests"));
        assert_eq!(fields.access, Some(Access::Supervised));
        assert_eq!(
            fields.triggers,
            Some(vec![When::Schedule {
                repeat: Repeat::Weekdays { hour: 9, minute: 0 }
            }])
        );
        let wire = serde_json::to_value(Change::Create { fields }).unwrap();
        assert_eq!(wire["fields"]["triggers"][0]["type"], "schedule");
        assert!(wire["fields"].get("checkCommand").is_none());
    }

    #[test]
    fn every_trigger_type_is_read() {
        let triggers = json!([
            { "type": "schedule", "every": "minutes", "interval": 15 },
            { "type": "schedule", "every": "week", "weekdays": [5, 1, 5], "hour": 8, "minute": 30 },
            { "type": "schedule", "every": "month", "day": 31, "hour": 8 },
            { "type": "schedule", "every": "cron", "cron": "0 9 * * 1-5" },
            { "type": "once", "at": "2030-01-31T09:00" },
            { "type": "github", "event": "pullRequestOpened", "repos": ["https://github.com/rs/cors"],
              "filters": [{ "field": "baseBranch", "op": "is", "value": "main" }] },
            { "type": "webCall" },
            { "type": "after", "automationId": "s1", "outcome": "failed" }
        ]);
        let Change::Create { fields } = create(json!({ "triggers": triggers })).unwrap() else {
            panic!("expected a creation");
        };
        let triggers = fields.triggers.unwrap();
        assert_eq!(triggers.len(), 8);
        assert_eq!(
            triggers[1],
            When::Schedule {
                repeat: Repeat::Weekly {
                    weekdays: vec![1, 5],
                    hour: 8,
                    minute: 30
                }
            }
        );
        assert!(matches!(&triggers[5], When::Github { repos, .. } if repos == &["rs/cors"]));
    }

    #[test]
    fn what_does_not_fit_is_refused_and_nothing_unknown_passes_silently() {
        for extra in [
            json!({ "name": "" }),
            json!({ "name": "x".repeat(61) }),
            json!({ "instructions": "  " }),
            json!({ "triggers": [{ "type": "schedule", "every": "minutes", "interval": 1 }] }),
            json!({ "triggers": [{ "type": "schedule", "every": "day" }] }),
            json!({ "triggers": [{ "type": "schedule", "every": "cron", "cron": "always" }] }),
            json!({ "triggers": [{ "type": "schedule", "every": "week", "hour": 1 }] }),
            json!({ "triggers": [{ "type": "once", "at": "2020-01-01T09:00" }] }),
            json!({ "triggers": [{ "type": "github", "event": "ciFailed", "repos": ["../x"] }] }),
            json!({ "triggers": [{ "type": "github", "event": "mentioned", "repos": ["a/b"] }] }),
            json!({ "triggers": [{ "type": "webCall", "token": "x" }] }),
            json!({ "retries": 4 }),
            json!({ "timeLimitMinutes": 2 }),
            json!({ "alwaysAllow": ["rm"] }),
            json!({ "automationId": "s1" }),
        ] {
            assert!(create(extra.clone()).is_err(), "{extra}");
        }
        let bare = json!({ "automationId": "s1" });
        assert!(parse("automation_update", &bare, NOW).is_err());
        assert!(parse("automation_delete", &json!({}), NOW).is_err());
        assert!(parse("automation_list", &json!({}), NOW).is_err());
    }

    #[test]
    fn a_run_reaches_only_its_own_automation() {
        let update = |id: &str| {
            let args = json!({ "automationId": id, "access": "full" });
            parse("automation_update", &args, NOW).unwrap()
        };
        let named = |tool: &str| parse(tool, &json!({ "automationId": "s1" }), NOW).unwrap();
        assert!(in_scope(&update("s1"), Some("s1")).is_ok());
        assert!(in_scope(&update("s2"), Some("s1")).is_err());
        assert!(in_scope(&named("automation_delete"), Some("s2")).is_err());
        assert!(in_scope(&named("automation_run"), Some("s1")).is_err());
        assert!(in_scope(&create(json!({})).unwrap(), Some("s1")).is_err());
        assert!(in_scope(&create(json!({})).unwrap(), None).is_ok());
    }

    #[test]
    fn a_change_is_handed_out_once_and_only_for_a_yes() {
        let proposals = Proposals::default();
        let change = Change::Delete {
            schedule_id: "s1".into(),
        };
        let first = proposals.add(change.clone()).unwrap();
        assert_eq!(
            proposals.answer(&first.id, true).unwrap(),
            Some(change.clone())
        );
        assert!(proposals.answer(&first.id, true).is_err());
        let second = proposals.add(change).unwrap();
        assert_eq!(proposals.answer(&second.id, false).unwrap(), None);
        assert!(proposals.answer(&second.id, true).is_err());
        assert!(proposals.answer("made-up", true).is_err());
    }
}
