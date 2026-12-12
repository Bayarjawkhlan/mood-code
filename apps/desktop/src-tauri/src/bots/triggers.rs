use serde::{Deserialize, Serialize};

use super::store::BotProject;
use crate::agents::Access;
use crate::automation::scheduler::Repeat;
use crate::error::{AppError, AppResult};

const NAME_MAX_CHARS: usize = 60;
const PROMPT_MAX_CHARS: usize = 20_000;
pub const TRIGGERS_MAX: usize = 50;

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum GithubEvent {
    CiFailed,
    PullRequestOpened,
    ReviewRequested,
    IssueOpened,
    IssueLabeled,
    Mentioned,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum TriggerWhen {
    Schedule {
        repeat: Repeat,
    },
    // GitHub polling (spec 0076 phase 3) fills this in; until then saving one is refused.
    Github {
        event: GithubEvent,
        repos: Vec<String>,
        branch: Option<String>,
        label: Option<String>,
    },
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum WorkIn {
    Chat,
    Worktree { project_id: String },
    Checkout { project_id: String },
}

impl WorkIn {
    fn project_id(&self) -> Option<&str> {
        match self {
            Self::Chat => None,
            Self::Worktree { project_id } | Self::Checkout { project_id } => Some(project_id),
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Trigger {
    pub id: String,
    pub name: String,
    pub when: TriggerWhen,
    pub prompt: String,
    pub work_in: WorkIn,
    pub access: Access,
    pub enabled: bool,
    // Due times at or before this are handled: set on create, on a new `when`, and on every resume.
    pub anchor_at: i64,
    pub created_at: i64,
}

#[derive(Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TriggerDraft {
    pub name: String,
    pub when: TriggerWhen,
    pub prompt: String,
    pub work_in: WorkIn,
    pub access: Access,
    pub enabled: bool,
}

fn check_name(raw: &str) -> AppResult<String> {
    let name = raw.split_whitespace().collect::<Vec<_>>().join(" ");
    if name.is_empty() {
        return Err(AppError::msg("A trigger needs a name"));
    }
    if name.chars().count() > NAME_MAX_CHARS {
        return Err(AppError::msg(format!(
            "A trigger's name can have at most {NAME_MAX_CHARS} characters"
        )));
    }
    Ok(name)
}

fn check_when(when: &TriggerWhen) -> AppResult<()> {
    match when {
        TriggerWhen::Schedule {
            repeat: Repeat::Manual,
        } => Err(AppError::msg(
            "Pick when the trigger runs: hourly, daily, weekdays, weekly or a cron pattern",
        )),
        TriggerWhen::Schedule { repeat } => repeat.cron().map(|_| ()),
        TriggerWhen::Github { .. } => Err(AppError::msg(
            "GitHub triggers arrive with the GitHub channel; only schedules can be saved for now",
        )),
    }
}

// The draft as it is stored: a one-line name, a trimmed prompt, and a place that is one of the bot's projects.
pub fn checked(draft: TriggerDraft, projects: &[BotProject]) -> AppResult<TriggerDraft> {
    let name = check_name(&draft.name)?;
    let prompt = draft.prompt.trim().to_string();
    if prompt.is_empty() {
        return Err(AppError::msg("Say what the bot should do when it fires"));
    }
    if prompt.chars().count() > PROMPT_MAX_CHARS {
        return Err(AppError::msg(format!(
            "A trigger's instructions can have at most {PROMPT_MAX_CHARS} characters"
        )));
    }
    check_when(&draft.when)?;
    if let Some(project_id) = draft.work_in.project_id()
        && !projects.iter().any(|project| project.id == project_id)
    {
        return Err(AppError::msg(
            "A trigger can only work in one of the bot's projects",
        ));
    }
    Ok(TriggerDraft {
        name,
        prompt,
        ..draft
    })
}

pub fn created(draft: TriggerDraft, id: String, now: i64) -> Trigger {
    Trigger {
        id,
        name: draft.name,
        when: draft.when,
        prompt: draft.prompt,
        work_in: draft.work_in,
        access: draft.access,
        enabled: draft.enabled,
        anchor_at: now,
        created_at: now,
    }
}

// A new `when` or a resume starts counting from now, so times that passed meanwhile never fire.
pub fn updated(before: &Trigger, draft: TriggerDraft, now: i64) -> Trigger {
    let restart = before.when != draft.when || (draft.enabled && !before.enabled);
    Trigger {
        id: before.id.clone(),
        name: draft.name,
        when: draft.when,
        prompt: draft.prompt,
        work_in: draft.work_in,
        access: draft.access,
        enabled: draft.enabled,
        anchor_at: if restart { now } else { before.anchor_at },
        created_at: before.created_at,
    }
}

pub fn with_enabled(before: &Trigger, enabled: bool, now: i64) -> Trigger {
    Trigger {
        enabled,
        anchor_at: if enabled && !before.enabled {
            now
        } else {
            before.anchor_at
        },
        ..before.clone()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn projects() -> Vec<BotProject> {
        vec![BotProject {
            id: "p1".into(),
            name: "cors".into(),
            path: "/work/cors".into(),
        }]
    }

    fn draft() -> TriggerDraft {
        TriggerDraft {
            name: "  Weekday   triage ".into(),
            when: TriggerWhen::Schedule {
                repeat: Repeat::Weekdays { hour: 9, minute: 0 },
            },
            prompt: "\nTriage new issues.\n".into(),
            work_in: WorkIn::Chat,
            access: Access::Supervised,
            enabled: true,
        }
    }

    #[test]
    fn a_draft_is_tidied_and_kept() {
        let tidy = checked(draft(), &projects()).unwrap();
        assert_eq!(tidy.name, "Weekday triage");
        assert_eq!(tidy.prompt, "Triage new issues.");
        let worktree = TriggerDraft {
            work_in: WorkIn::Worktree {
                project_id: "p1".into(),
            },
            ..draft()
        };
        assert!(checked(worktree, &projects()).is_ok());
    }

    #[test]
    fn bad_drafts_are_refused() {
        let cases = [
            TriggerDraft {
                name: " ".into(),
                ..draft()
            },
            TriggerDraft {
                prompt: "  ".into(),
                ..draft()
            },
            TriggerDraft {
                when: TriggerWhen::Schedule {
                    repeat: Repeat::Manual,
                },
                ..draft()
            },
            TriggerDraft {
                when: TriggerWhen::Schedule {
                    repeat: Repeat::Custom {
                        cron: "every day".into(),
                    },
                },
                ..draft()
            },
            TriggerDraft {
                when: TriggerWhen::Github {
                    event: GithubEvent::CiFailed,
                    repos: vec!["rs/cors".into()],
                    branch: Some("main".into()),
                    label: None,
                },
                ..draft()
            },
            TriggerDraft {
                work_in: WorkIn::Checkout {
                    project_id: "elsewhere".into(),
                },
                ..draft()
            },
            TriggerDraft {
                name: "x".repeat(NAME_MAX_CHARS + 1),
                ..draft()
            },
        ];
        for case in cases {
            assert!(checked(case.clone(), &projects()).is_err(), "{case:?}");
        }
    }

    #[test]
    fn a_new_when_or_a_resume_restarts_the_count() {
        let first = created(checked(draft(), &projects()).unwrap(), "t1".into(), 100);
        assert_eq!((first.anchor_at, first.created_at), (100, 100));
        let renamed = updated(
            &first,
            TriggerDraft {
                name: "Triage".into(),
                ..draft()
            },
            200,
        );
        assert_eq!(renamed.anchor_at, 100);
        let moved = updated(
            &first,
            TriggerDraft {
                when: TriggerWhen::Schedule {
                    repeat: Repeat::Daily { hour: 7, minute: 0 },
                },
                ..draft()
            },
            300,
        );
        assert_eq!(moved.anchor_at, 300);
        assert_eq!(moved.created_at, 100);
        let paused = with_enabled(&first, false, 400);
        assert_eq!(paused.anchor_at, 100);
        assert_eq!(with_enabled(&paused, true, 500).anchor_at, 500);
        assert_eq!(with_enabled(&first, true, 600).anchor_at, 100);
    }

    #[test]
    fn triggers_read_and_write_the_wire_format() {
        let trigger: Trigger = serde_json::from_str(
            r#"{"id":"t1","name":"Weekday triage","when":{"type":"schedule","repeat":{"type":"weekdays","hour":9,"minute":0}},
                "prompt":"Triage.","workIn":{"type":"worktree","projectId":"p1"},"access":"supervised","enabled":true,
                "anchorAt":1,"createdAt":1}"#,
        )
        .unwrap();
        assert_eq!(
            trigger.work_in,
            WorkIn::Worktree {
                project_id: "p1".into()
            }
        );
        let github = serde_json::to_value(TriggerWhen::Github {
            event: GithubEvent::CiFailed,
            repos: vec![],
            branch: None,
            label: None,
        })
        .unwrap();
        assert_eq!(github["type"], "github");
        assert_eq!(github["event"], "ciFailed");
    }
}
