use serde::{Deserialize, Serialize};

use super::access::{repo_of, same_repo};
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

const REPOS_MAX: usize = 20;
const LABEL_MAX_CHARS: usize = 50;
const BRANCH_MAX_CHARS: usize = 255;

fn tidy(raw: Option<String>, max: usize) -> Option<String> {
    raw.map(|text| text.trim().chars().take(max).collect::<String>())
        .filter(|text| !text.is_empty())
}

// A GitHub `when` keeps only what its event reads: a branch for CI and pull requests, a label for Issue labeled.
fn checked_when(when: TriggerWhen) -> AppResult<TriggerWhen> {
    match when {
        TriggerWhen::Schedule {
            repeat: Repeat::Manual,
        } => Err(AppError::msg(
            "Pick when the trigger runs: hourly, daily, weekdays, weekly or a cron pattern",
        )),
        TriggerWhen::Schedule { repeat } => {
            repeat.cron()?;
            Ok(TriggerWhen::Schedule { repeat })
        }
        TriggerWhen::Github {
            event,
            repos,
            branch,
            label,
        } => {
            let mut tidy_repos: Vec<String> = Vec::new();
            for raw in &repos {
                let repo = repo_of(raw)?;
                if !tidy_repos.iter().any(|known| same_repo(known, &repo)) {
                    tidy_repos.push(repo);
                }
            }
            if tidy_repos.is_empty() {
                return Err(AppError::msg(
                    "Add the repositories this trigger watches, as owner/name",
                ));
            }
            if tidy_repos.len() > REPOS_MAX {
                return Err(AppError::msg(format!(
                    "A trigger can watch at most {REPOS_MAX} repositories"
                )));
            }
            let branch = match event {
                GithubEvent::CiFailed | GithubEvent::PullRequestOpened => {
                    tidy(branch, BRANCH_MAX_CHARS)
                }
                _ => None,
            };
            let label = match event {
                GithubEvent::IssueLabeled => Some(
                    tidy(label, LABEL_MAX_CHARS)
                        .ok_or_else(|| AppError::msg("Say which label starts the trigger"))?,
                ),
                _ => None,
            };
            Ok(TriggerWhen::Github {
                event,
                repos: tidy_repos,
                branch,
                label,
            })
        }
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
    let when = checked_when(draft.when)?;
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
        when,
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
                    repos: vec![],
                    branch: Some("main".into()),
                    label: None,
                },
                ..draft()
            },
            TriggerDraft {
                when: TriggerWhen::Github {
                    event: GithubEvent::IssueLabeled,
                    repos: vec!["rs/cors".into()],
                    branch: None,
                    label: Some("  ".into()),
                },
                ..draft()
            },
            TriggerDraft {
                when: TriggerWhen::Github {
                    event: GithubEvent::IssueOpened,
                    repos: vec!["not a repo".into()],
                    branch: None,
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
    fn github_whens_keep_only_what_their_event_reads() {
        let ci = TriggerDraft {
            when: TriggerWhen::Github {
                event: GithubEvent::CiFailed,
                repos: vec!["rs/cors".into(), "https://github.com/rs/cors".into()],
                branch: Some(" main ".into()),
                label: Some("ignored".into()),
            },
            ..draft()
        };
        assert_eq!(
            checked(ci, &projects()).unwrap().when,
            TriggerWhen::Github {
                event: GithubEvent::CiFailed,
                repos: vec!["rs/cors".into()],
                branch: Some("main".into()),
                label: None,
            }
        );
        let labeled = TriggerDraft {
            when: TriggerWhen::Github {
                event: GithubEvent::IssueLabeled,
                repos: vec!["rs/cors".into()],
                branch: Some("main".into()),
                label: Some(" bot:moss ".into()),
            },
            ..draft()
        };
        assert_eq!(
            checked(labeled, &projects()).unwrap().when,
            TriggerWhen::Github {
                event: GithubEvent::IssueLabeled,
                repos: vec!["rs/cors".into()],
                branch: None,
                label: Some("bot:moss".into()),
            }
        );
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
