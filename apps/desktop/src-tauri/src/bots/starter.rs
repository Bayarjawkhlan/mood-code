use std::fmt::Write;

use croner::parser::{CronParser, Seconds, Year};
use serde::{Deserialize, Serialize};

use super::text::one_line_of;
use crate::automation::repeat::{MAX_EVERY_MINUTES, MIN_EVERY_MINUTES};
use crate::error::{AppError, AppResult};

const NAME_MAX_CHARS: usize = 60;
const PROMPT_MAX_CHARS: usize = 8_000;
const STARTERS_MAX: usize = 20;

// What a template or a shared file brings along. It names no repository, project or access, and never runs: the bot
// or its owner makes a real trigger from it.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct StarterTrigger {
    pub name: String,
    pub when: StarterWhen,
    pub prompt: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum StarterWhen {
    Schedule { repeat: StarterRepeat },
    Github { event: StarterEvent },
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum StarterRepeat {
    Minutes {
        every: u32,
    },
    Hourly {
        minute: u8,
    },
    Daily {
        hour: u8,
        minute: u8,
    },
    Weekdays {
        hour: u8,
        minute: u8,
    },
    Weekly {
        weekdays: Vec<u8>,
        hour: u8,
        minute: u8,
    },
    Monthly {
        day: u8,
        hour: u8,
        minute: u8,
    },
    Custom {
        cron: String,
    },
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum StarterEvent {
    CiFailed,
    CiPassed,
    PullRequestOpened,
    PullRequestReady,
    PullRequestMerged,
    PullRequestClosed,
    ReviewRequested,
    IssueOpened,
    IssueLabeled,
    ReleasePublished,
    Mentioned,
}

const DAYS: [&str; 7] = [
    "Sunday",
    "Monday",
    "Tuesday",
    "Wednesday",
    "Thursday",
    "Friday",
    "Saturday",
];

fn is_repeat(repeat: &StarterRepeat) -> bool {
    let time = |hour: u8, minute: u8| hour < 24 && minute < 60;
    match repeat {
        StarterRepeat::Minutes { every } => (MIN_EVERY_MINUTES..=MAX_EVERY_MINUTES).contains(every),
        StarterRepeat::Hourly { minute } => *minute < 60,
        StarterRepeat::Daily { hour, minute } | StarterRepeat::Weekdays { hour, minute } => {
            time(*hour, *minute)
        }
        StarterRepeat::Weekly {
            weekdays,
            hour,
            minute,
        } => {
            time(*hour, *minute)
                && (1..=7).contains(&weekdays.len())
                && weekdays.iter().all(|day| *day < 7)
        }
        StarterRepeat::Monthly { day, hour, minute } => {
            time(*hour, *minute) && (1..=31).contains(day)
        }
        StarterRepeat::Custom { cron } => {
            cron.len() <= 100
                && CronParser::builder()
                    .seconds(Seconds::Disallowed)
                    .year(Year::Disallowed)
                    .build()
                    .parse(cron)
                    .is_ok()
        }
    }
}

pub fn checked(starters: Vec<StarterTrigger>) -> AppResult<Vec<StarterTrigger>> {
    if starters.len() > STARTERS_MAX {
        return Err(AppError::msg(format!(
            "A bot can come with at most {STARTERS_MAX} triggers"
        )));
    }
    starters
        .into_iter()
        .map(|starter| {
            let name = one_line_of(&starter.name, NAME_MAX_CHARS, "A trigger's name")?;
            let prompt = starter.prompt.trim().to_string();
            if prompt.is_empty() || prompt.chars().count() > PROMPT_MAX_CHARS {
                return Err(AppError::msg(format!(
                    "The instructions of the trigger “{name}” must have 1 to {PROMPT_MAX_CHARS} characters"
                )));
            }
            if let StarterWhen::Schedule { repeat } = &starter.when
                && !is_repeat(repeat)
            {
                return Err(AppError::msg(format!(
                    "The trigger “{name}” has a time that does not exist"
                )));
            }
            Ok(StarterTrigger {
                name,
                prompt,
                when: starter.when,
            })
        })
        .collect()
}

// For the agent, in the words of the bot_trigger_create tool.
fn when_text(when: &StarterWhen) -> String {
    match when {
        StarterWhen::Schedule { repeat } => match repeat {
            // The tool has no "every N minutes", so only what cron can say is offered to the agent.
            StarterRepeat::Minutes { every } if *every < 60 && 60u32.is_multiple_of(*every) => {
                format!("schedule: cron */{every} * * * *")
            }
            StarterRepeat::Minutes { every } => {
                format!("schedule: every {every} minutes, which only the owner can set in Triggers")
            }
            StarterRepeat::Hourly { minute } => format!("schedule: every hour at :{minute:02}"),
            StarterRepeat::Daily { hour, minute } => {
                format!("schedule: every day at {hour:02}:{minute:02}")
            }
            StarterRepeat::Weekdays { hour, minute } => {
                format!("schedule: every weekday at {hour:02}:{minute:02}")
            }
            StarterRepeat::Weekly {
                weekdays,
                hour,
                minute,
            } => {
                let days: Vec<&str> = weekdays
                    .iter()
                    .filter_map(|day| DAYS.get(usize::from(*day)).copied())
                    .collect();
                format!(
                    "schedule: every {} at {hour:02}:{minute:02}",
                    days.join(" and ")
                )
            }
            StarterRepeat::Monthly { day, hour, minute } => {
                format!("schedule: cron {minute} {hour} {day} * *")
            }
            StarterRepeat::Custom { cron } => format!("schedule: cron {cron}"),
        },
        StarterWhen::Github { event } => {
            let event = match event {
                StarterEvent::CiFailed => "CI failed",
                StarterEvent::CiPassed => "CI passed",
                StarterEvent::PullRequestOpened => "Pull request opened",
                StarterEvent::PullRequestReady => "Pull request ready for review",
                StarterEvent::PullRequestMerged => "Pull request merged",
                StarterEvent::PullRequestClosed => "Pull request closed",
                StarterEvent::ReviewRequested => "Review requested",
                StarterEvent::IssueOpened => "Issue opened",
                StarterEvent::IssueLabeled => "Issue labeled",
                StarterEvent::ReleasePublished => "Release published",
                StarterEvent::Mentioned => "Mentioned",
            };
            format!("GitHub event: {event}")
        }
    }
}

pub fn block(starters: &[StarterTrigger]) -> Option<String> {
    if starters.is_empty() {
        return None;
    }
    let mut text = String::from(
        "<starter_triggers>\nYou came with these triggers. None of them runs yet. Set one up only after the owner \
         said yes to it, with the repositories or channels they named written into its instructions. For a schedule, \
         call bot_trigger_create. For a GitHub event, the owner adds it in your Triggers section: give them the event \
         and the finished instructions to paste.\n",
    );
    for starter in starters {
        let _ = write!(
            text,
            "\n- {} ({})\n  Instructions: {}\n",
            starter.name,
            when_text(&starter.when),
            starter.prompt.replace('\n', "\n  ")
        );
    }
    text.push_str("</starter_triggers>");
    Some(text)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn read(json: &str) -> Result<StarterTrigger, serde_json::Error> {
        serde_json::from_str(json)
    }

    fn weekly(weekdays: Vec<u8>, hour: u8) -> StarterTrigger {
        StarterTrigger {
            name: "  Weekly   list ".into(),
            when: StarterWhen::Schedule {
                repeat: StarterRepeat::Weekly {
                    weekdays,
                    hour,
                    minute: 0,
                },
            },
            prompt: "\nList stale branches.\n".into(),
        }
    }

    #[test]
    fn a_starter_trigger_cannot_bring_access_a_project_or_a_repository() {
        let plain = r#"{"name":"CI","when":{"type":"github","event":"ciFailed"},"prompt":"p"}"#;
        assert!(read(plain).is_ok());
        for bad in [
            r#"{"name":"CI","when":{"type":"github","event":"ciFailed"},"prompt":"p","access":"full"}"#,
            r#"{"name":"CI","when":{"type":"github","event":"ciFailed"},"prompt":"p","enabled":true}"#,
            r#"{"name":"CI","when":{"type":"github","event":"ciFailed","repos":["a/b"]},"prompt":"p"}"#,
            r#"{"name":"CI","when":{"type":"schedule","repeat":{"type":"daily","hour":9,"minute":0,"tz":"x"}},"prompt":"p"}"#,
            r#"{"name":"CI","when":{"type":"webhook","url":"http://x"},"prompt":"p"}"#,
        ] {
            assert!(read(bad).is_err(), "{bad}");
        }
    }

    fn minutes(every: u32) -> StarterTrigger {
        StarterTrigger {
            when: StarterWhen::Schedule {
                repeat: StarterRepeat::Minutes { every },
            },
            ..weekly(vec![1], 9)
        }
    }

    #[test]
    fn names_are_one_line_and_times_exist() {
        let kept = checked(vec![weekly(vec![1], 9)]).unwrap();
        assert_eq!(kept[0].name, "Weekly list");
        assert_eq!(kept[0].prompt, "List stale branches.");
        assert!(checked(vec![weekly(vec![], 9)]).is_err());
        assert!(checked(vec![weekly(vec![7], 9)]).is_err());
        assert!(checked(vec![weekly(vec![1], 24)]).is_err());
        let cron = |cron: &str| StarterTrigger {
            when: StarterWhen::Schedule {
                repeat: StarterRepeat::Custom { cron: cron.into() },
            },
            ..weekly(vec![1], 9)
        };
        assert!(checked(vec![cron("0 9 1 * *")]).is_ok());
        assert!(checked(vec![cron("* * * * * *")]).is_err());
        assert!(checked(vec![minutes(5)]).is_ok());
        assert!(checked(vec![minutes(4)]).is_err());
        assert!(checked(vec![minutes(1441)]).is_err());
        let hidden = StarterTrigger {
            name: "Weekly\u{202e}list".into(),
            ..weekly(vec![1], 9)
        };
        assert!(checked(vec![hidden]).is_err());
        assert!(checked(vec![weekly(vec![1], 9); STARTERS_MAX + 1]).is_err());
    }

    #[test]
    fn the_agent_reads_what_each_one_does_and_that_none_runs() {
        let text = block(&checked(vec![weekly(vec![1, 4], 9)]).unwrap()).unwrap();
        assert!(text.contains("None of them runs yet"));
        assert!(text.contains("- Weekly list (schedule: every Monday and Thursday at 09:00)"));
        let text = block(&checked(vec![minutes(15), minutes(45)]).unwrap()).unwrap();
        assert!(text.contains("(schedule: cron */15 * * * *)"));
        assert!(text.contains("every 45 minutes, which only the owner can set"));
        assert_eq!(block(&[]), None);
    }
}
