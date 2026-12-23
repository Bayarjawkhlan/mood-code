use serde::{Deserialize, Serialize};

use super::access;
use super::store::BotProject;
use crate::agents::Access;
use crate::automation::github::events::{GithubEvent, repo_of, same_repo};
use crate::automation::github::filters::{Filter, FilterField, FilterOp};
use crate::automation::repeat::Repeat;
use crate::error::{AppError, AppResult};

const NAME_MAX_CHARS: usize = 60;
const PROMPT_MAX_CHARS: usize = 20_000;
pub const TRIGGERS_MAX: usize = 50;

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(
    tag = "type",
    from = "SavedWhen",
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
        filters: Vec<Filter>,
    },
}

// Before filters a trigger had one branch or label; files saved then still open.
#[derive(Deserialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
enum SavedWhen {
    Schedule {
        repeat: Repeat,
    },
    Github {
        event: GithubEvent,
        repos: Vec<String>,
        #[serde(default)]
        filters: Vec<Filter>,
        #[serde(default)]
        branch: Option<String>,
        #[serde(default)]
        label: Option<String>,
    },
}

impl From<SavedWhen> for TriggerWhen {
    fn from(saved: SavedWhen) -> Self {
        match saved {
            SavedWhen::Schedule { repeat } => Self::Schedule { repeat },
            SavedWhen::Github {
                event,
                repos,
                mut filters,
                branch,
                label,
            } => {
                let branch_field = match event {
                    GithubEvent::CiFailed | GithubEvent::CiPassed => FilterField::HeadBranch,
                    _ => FilterField::BaseBranch,
                };
                filters.extend(branch.map(|branch| Filter::is(branch_field, &branch)));
                filters.extend(label.map(|label| Filter::is(FilterField::Label, &label)));
                Self::Github {
                    event,
                    repos,
                    filters,
                }
            }
        }
    }
}

// What happens to a run that is due while the last one still goes. The page applies it with the automations' rules.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Overlap {
    Skip,
    Wait,
    Parallel,
}

impl Overlap {
    fn of(when: &TriggerWhen) -> Self {
        match when {
            TriggerWhen::Schedule { .. } => Self::Skip,
            TriggerWhen::Github { .. } => Self::Wait,
        }
    }
}

// A trigger made while the bot worked for someone else. It never fires before the owner agrees.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Proposal {
    pub by: String,
    pub cap: Access,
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
#[serde(rename_all = "camelCase", from = "SavedTrigger")]
pub struct Trigger {
    pub id: String,
    pub name: String,
    pub when: TriggerWhen,
    pub prompt: String,
    pub work_in: WorkIn,
    pub access: Access,
    pub enabled: bool,
    pub overlap: Overlap,
    pub retries: u8,
    pub proposal: Option<Proposal>,
    // What happened at or before this is handled: set on create, on a new `when`, and on every resume.
    pub anchor_at: i64,
    pub created_at: i64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SavedTrigger {
    id: String,
    name: String,
    when: TriggerWhen,
    prompt: String,
    work_in: WorkIn,
    access: Access,
    enabled: bool,
    overlap: Option<Overlap>,
    #[serde(default)]
    retries: u8,
    proposal: Option<Proposal>,
    anchor_at: i64,
    created_at: i64,
}

impl From<SavedTrigger> for Trigger {
    fn from(saved: SavedTrigger) -> Self {
        Self {
            overlap: saved.overlap.unwrap_or(Overlap::of(&saved.when)),
            id: saved.id,
            name: saved.name,
            when: saved.when,
            prompt: saved.prompt,
            work_in: saved.work_in,
            access: saved.access,
            enabled: saved.enabled,
            retries: saved.retries,
            proposal: saved.proposal,
            anchor_at: saved.anchor_at,
            created_at: saved.created_at,
        }
    }
}

impl Trigger {
    pub fn is_live(&self) -> bool {
        self.enabled && self.proposal.is_none()
    }

    pub fn is_schedule(&self) -> bool {
        matches!(self.when, TriggerWhen::Schedule { .. })
    }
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
    pub overlap: Overlap,
    pub retries: u8,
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
const FILTERS_MAX: usize = 10;
const FILTER_MAX_CHARS: usize = 255;
const RETRIES_MAX: u8 = 3;

fn checked_filters(event: GithubEvent, filters: Vec<Filter>) -> AppResult<Vec<Filter>> {
    let filters: Vec<Filter> = filters
        .into_iter()
        .map(|filter| Filter {
            value: filter.value.trim().chars().take(FILTER_MAX_CHARS).collect(),
            ..filter
        })
        .filter(|filter| !filter.value.is_empty())
        .collect();
    if filters.len() > FILTERS_MAX {
        return Err(AppError::msg(format!(
            "A trigger can have at most {FILTERS_MAX} filters"
        )));
    }
    let names_label = |filter: &Filter| {
        filter.field == FilterField::Label
            && matches!(filter.op, FilterOp::Is | FilterOp::StartsWith)
    };
    if event == GithubEvent::IssueLabeled && !filters.iter().any(names_label) {
        return Err(AppError::msg("Say which label starts the trigger"));
    }
    Ok(filters)
}

fn checked_when(when: TriggerWhen) -> AppResult<TriggerWhen> {
    match when {
        TriggerWhen::Schedule {
            repeat: Repeat::Manual,
        } => Err(AppError::msg(
            "Pick when the trigger runs: hourly, daily, weekdays, weekly, monthly or a cron pattern",
        )),
        TriggerWhen::Schedule { repeat } => {
            repeat.timing()?;
            Ok(TriggerWhen::Schedule { repeat })
        }
        TriggerWhen::Github {
            event,
            repos,
            filters,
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
            Ok(TriggerWhen::Github {
                event,
                repos: tidy_repos,
                filters: checked_filters(event, filters)?,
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
    if draft.retries > RETRIES_MAX {
        return Err(AppError::msg(format!(
            "A trigger can try again at most {RETRIES_MAX} times"
        )));
    }
    // Runs side by side must not share files, so only a worker with its own worktree may.
    let overlap = match draft.overlap {
        Overlap::Parallel if !matches!(draft.work_in, WorkIn::Worktree { .. }) => Overlap::Wait,
        overlap => overlap,
    };
    Ok(TriggerDraft {
        name,
        prompt,
        when,
        overlap,
        ..draft
    })
}

fn capped(access: Access, proposal: Option<&Proposal>) -> Access {
    proposal.map_or(access, |proposal| access::lower(access, proposal.cap))
}

pub fn created(draft: TriggerDraft, proposal: Option<Proposal>, id: String, now: i64) -> Trigger {
    Trigger {
        id,
        name: draft.name,
        when: draft.when,
        prompt: draft.prompt,
        work_in: draft.work_in,
        access: capped(draft.access, proposal.as_ref()),
        enabled: draft.enabled,
        overlap: draft.overlap,
        retries: draft.retries,
        proposal,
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
        access: capped(draft.access, before.proposal.as_ref()),
        enabled: draft.enabled,
        overlap: draft.overlap,
        retries: draft.retries,
        proposal: before.proposal.clone(),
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

// The owner's yes. The access stays at what the person who asked may use; the owner can raise it afterwards.
pub fn approved(before: &Trigger, now: i64) -> Trigger {
    Trigger {
        proposal: None,
        anchor_at: now,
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
            overlap: Overlap::Skip,
            retries: 0,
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
                    filters: vec![],
                },
                ..draft()
            },
            TriggerDraft {
                when: TriggerWhen::Github {
                    event: GithubEvent::IssueLabeled,
                    repos: vec!["rs/cors".into()],
                    filters: vec![Filter::is(FilterField::Label, "  ")],
                },
                ..draft()
            },
            TriggerDraft {
                when: TriggerWhen::Github {
                    event: GithubEvent::IssueOpened,
                    repos: vec!["not a repo".into()],
                    filters: vec![],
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
                retries: 4,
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
    fn repositories_and_filters_are_tidied() {
        let ci = TriggerDraft {
            when: TriggerWhen::Github {
                event: GithubEvent::CiFailed,
                repos: vec!["rs/cors".into(), "https://github.com/rs/cors".into()],
                filters: vec![
                    Filter::is(FilterField::HeadBranch, " main "),
                    Filter::is(FilterField::Author, "  "),
                ],
            },
            overlap: Overlap::Parallel,
            ..draft()
        };
        let tidy = checked(ci, &projects()).unwrap();
        assert_eq!(
            tidy.when,
            TriggerWhen::Github {
                event: GithubEvent::CiFailed,
                repos: vec!["rs/cors".into()],
                filters: vec![Filter::is(FilterField::HeadBranch, "main")],
            }
        );
        assert_eq!(tidy.overlap, Overlap::Wait);
    }

    #[test]
    fn a_trigger_asked_for_by_someone_else_waits_at_their_access() {
        let by_ana = Proposal {
            by: "ana-k".into(),
            cap: Access::Supervised,
        };
        let wide = TriggerDraft {
            access: Access::Full,
            ..checked(draft(), &projects()).unwrap()
        };
        let made = created(wide.clone(), Some(by_ana), "t1".into(), 100);
        assert_eq!(made.access, Access::Supervised);
        assert!(made.enabled && !made.is_live());
        let edited = updated(&made, wide.clone(), 200);
        assert_eq!(edited.access, Access::Supervised);
        assert!(!edited.is_live() && !with_enabled(&made, true, 300).is_live());
        let agreed = approved(&edited, 400);
        assert!(agreed.is_live());
        assert_eq!((agreed.access, agreed.anchor_at), (Access::Supervised, 400));
        assert_eq!(updated(&agreed, wide, 500).access, Access::Full);
    }

    #[test]
    fn triggers_saved_before_filters_still_open() {
        let read = |when: &str| -> Trigger {
            serde_json::from_str(&format!(
                r#"{{"id":"t1","name":"CI","when":{when},"prompt":"Fix.","workIn":{{"type":"chat"}},"access":"auto",
                    "enabled":true,"anchorAt":1,"createdAt":1}}"#
            ))
            .unwrap()
        };
        let ci = read(
            r#"{"type":"github","event":"ciFailed","repos":["rs/cors"],"branch":"main","label":null}"#,
        );
        assert_eq!(
            ci.when,
            TriggerWhen::Github {
                event: GithubEvent::CiFailed,
                repos: vec!["rs/cors".into()],
                filters: vec![Filter::is(FilterField::HeadBranch, "main")],
            }
        );
        assert_eq!((ci.overlap, ci.retries), (Overlap::Wait, 0));
        assert!(ci.is_live());
        let labeled = read(
            r#"{"type":"github","event":"issueLabeled","repos":["rs/cors"],"branch":null,"label":"bot:moss"}"#,
        );
        assert!(matches!(
            labeled.when,
            TriggerWhen::Github { filters, .. } if filters == [Filter::is(FilterField::Label, "bot:moss")]
        ));
        let timed = read(r#"{"type":"schedule","repeat":{"type":"daily","hour":9,"minute":0}}"#);
        assert_eq!(timed.overlap, Overlap::Skip);
        let again: Trigger = serde_json::from_value(serde_json::to_value(&timed).unwrap()).unwrap();
        assert_eq!(again, timed);
    }

    #[test]
    fn a_new_when_or_a_resume_restarts_the_count() {
        let first = created(
            checked(draft(), &projects()).unwrap(),
            None,
            "t1".into(),
            100,
        );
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
            filters: vec![],
        })
        .unwrap();
        assert_eq!(github["type"], "github");
        assert_eq!(github["event"], "ciFailed");
    }
}
