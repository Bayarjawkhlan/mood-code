use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::triggers::{Overlap, TriggerWhen};
use crate::automation::agent::{Every, RepeatArgs, repeat_of};
use crate::automation::github::events::GithubEvent;
use crate::automation::github::filters::Filter;
use crate::error::{AppError, AppResult};

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Place {
    Chat,
    Worktree,
    Checkout,
}

// The arguments of bot_trigger_create and bot_trigger_update. A field the app does not know is refused.
#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase", deny_unknown_fields, default)]
struct Args {
    trigger_id: Option<String>,
    starter: Option<String>,
    name: Option<String>,
    prompt: Option<String>,
    every: Option<Every>,
    interval: Option<u32>,
    hour: Option<u8>,
    minute: Option<u8>,
    weekdays: Option<Vec<u8>>,
    day: Option<u8>,
    cron: Option<String>,
    event: Option<GithubEvent>,
    repos: Option<Vec<String>>,
    filters: Option<Vec<Filter>>,
    work_in: Option<Place>,
    project: Option<String>,
    overlap: Option<Overlap>,
    retries: Option<u8>,
    enabled: Option<bool>,
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TriggerFields {
    trigger_id: Option<String>,
    starter: Option<String>,
    name: Option<String>,
    prompt: Option<String>,
    when: Option<TriggerWhen>,
    work_in: Option<Place>,
    project: Option<String>,
    overlap: Option<Overlap>,
    retries: Option<u8>,
    enabled: Option<bool>,
}

fn parse(args: Value) -> AppResult<TriggerFields> {
    let args: Args = serde_json::from_value(args)
        .map_err(|error| AppError::msg(format!("Those arguments do not fit: {error}")))?;
    let when = match (args.every, args.event) {
        (Some(_), Some(_)) => {
            return Err(AppError::msg(
                "Give every for a schedule or event for GitHub, not both",
            ));
        }
        (Some(every), None) => Some(TriggerWhen::Schedule {
            repeat: repeat_of(RepeatArgs {
                every,
                interval: args.interval,
                hour: args.hour,
                minute: args.minute,
                weekdays: args.weekdays,
                day: args.day,
                cron: args.cron,
            })?,
        }),
        (None, Some(event)) => Some(TriggerWhen::Github {
            event,
            repos: args
                .repos
                .filter(|repos| !repos.is_empty())
                .ok_or_else(|| AppError::msg("Say which repos to watch, as owner/name"))?,
            filters: args.filters.unwrap_or_default(),
        }),
        (None, None) => {
            let has_part = args.interval.is_some()
                || args.hour.is_some()
                || args.minute.is_some()
                || args.weekdays.is_some()
                || args.day.is_some()
                || args.cron.is_some()
                || args.repos.is_some()
                || args.filters.is_some();
            if has_part {
                return Err(AppError::msg(
                    "A new time needs every, and a new GitHub event needs event",
                ));
            }
            None
        }
    };
    Ok(TriggerFields {
        trigger_id: args.trigger_id,
        starter: args.starter,
        name: args.name,
        prompt: args.prompt,
        when,
        work_in: args.work_in,
        project: args.project.filter(|project| !project.trim().is_empty()),
        overlap: args.overlap,
        retries: args.retries,
        enabled: args.enabled,
    })
}

#[tauri::command]
pub fn bots_trigger_args(args: Value) -> AppResult<TriggerFields> {
    parse(args)
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;
    use crate::automation::repeat::Repeat;

    #[test]
    fn a_schedule_or_an_event_is_read_and_anything_unknown_is_refused() {
        let timed = parse(json!({ "name": "T", "every": "weekday", "hour": 9 })).unwrap();
        assert_eq!(
            timed.when,
            Some(TriggerWhen::Schedule {
                repeat: Repeat::Weekdays { hour: 9, minute: 0 }
            })
        );
        let github = json!({
            "event": "pullRequestOpened", "repos": ["rs/cors"],
            "filters": [{ "field": "baseBranch", "op": "is", "value": "main" }]
        });
        assert!(matches!(
            parse(github).unwrap().when,
            Some(TriggerWhen::Github { event: GithubEvent::PullRequestOpened, filters, .. }) if filters.len() == 1
        ));
        assert_eq!(parse(json!({ "enabled": false })).unwrap().when, None);
        for bad in [
            json!({ "every": "weekday" }),
            json!({ "every": "day", "hour": 9, "event": "ciFailed", "repos": ["rs/cors"] }),
            json!({ "event": "ciFailed" }),
            json!({ "hour": 9 }),
            json!({ "every": "day", "hour": 9, "access": "full" }),
        ] {
            assert!(parse(bad.clone()).is_err(), "{bad}");
        }
    }
}
