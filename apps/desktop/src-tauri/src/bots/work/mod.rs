mod git;
mod record;
mod scan;
mod send;
#[cfg(test)]
mod tests;
mod tree;

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, State};

use record::Record;
pub use record::{Begun, begin};
pub use scan::text_has_secret;
use scan::{Hold, Settled, Stop, hold};
use tree::{Made, Run};

use super::store::Bot;
use super::triggers::Trigger;
use crate::app::store::data_dir;
use crate::automation::github::events::{MARKER, same_repo};
use crate::automation::github::{OwnPulls, api};
use crate::automation::outside::{clip, field};
use crate::error::{AppError, AppResult, blocking};
use crate::git::issues::parse_github_remote;
use crate::git::source_control::GitProbe;
use crate::jobs::repo;
use crate::memory::Memory;

// What happens to a bot's branch once a run of a trigger has ended: a commit or none, as the owner set it, and maybe
// a draft pull request. The agent did the work; it has no part in this and gets no right to push for it.

const TITLE_MAX_CHARS: usize = 120;

pub fn github_repo_of(project: &Path) -> AppResult<String> {
    let url = repo::config(project, "remote.origin.url").unwrap_or_default();
    parse_github_remote(&url).ok_or_else(|| {
        AppError::msg(
            "This project’s remote “origin” is not a GitHub repository, so no pull request can be opened there",
        )
    })
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Place {
    // The top of the checkout, also when the project is a folder inside it.
    worktree: PathBuf,
    // When the agent stopped, in Unix ms.
    ended_at: Option<i64>,
}

// What the run was for, which names the commit and the pull request when the bot did not.
#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct About {
    title: String,
    reference: Option<String>,
    url: Option<String>,
    requester: Option<String>,
}

impl About {
    fn subject(&self) -> String {
        let title = field(Some(&self.title)).unwrap_or_else(|| "Work of a bot".into());
        match &self.reference {
            Some(reference) if !title.contains(reference.as_str()) => {
                format!("{}: {title}", field(Some(reference)).unwrap_or_default())
            }
            _ => title,
        }
    }

    fn body(&self, bot: &Bot) -> String {
        let mut lines = vec![format!("Made by {}, a Mood Code bot.", bot.name)];
        if let Some(url) = self
            .url
            .as_deref()
            .filter(|url| url.starts_with("https://"))
        {
            lines.push(format!("For {url}"));
        }
        if let Some(name) = field(self.requester.as_deref()) {
            lines.push(format!("Asked for by {name}."));
        }
        format!("{}\n\n{MARKER}:{} -->", lines.join("\n\n"), bot.handle)
    }
}

#[derive(Debug, Default, PartialEq)]
struct Settlement {
    made: Option<Made>,
    // Where commits that were taken back can still be found.
    kept: Vec<String>,
}

fn known(data: &Path, project: &Path, place: &Place) -> Settled<Record> {
    let record = record::load(data, &place.worktree)?;
    match record {
        Some(record) if record.project == record::whole(project)? => Ok(record),
        _ => hold(Hold::NoRecord),
    }
}

// Runs again after a crash without doing anything twice.
fn settle(run: &Run, about: &About, commits: bool) -> Settled<Settlement> {
    if commits {
        return Ok(Settlement {
            made: run.commit(&about.subject())?,
            kept: Vec::new(),
        });
    }
    Ok(Settlement {
        made: None,
        kept: run.take_back()?,
    })
}

#[derive(Serialize, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct WorkEnd {
    pull_request: Option<String>,
    kept: Vec<String>,
    hold: Option<Hold>,
    // For the owner: it can name folders and what Git said.
    problem: Option<String>,
}

fn refuse_default(branch: &str, default: &str) -> AppResult<()> {
    if branch.eq_ignore_ascii_case(default) {
        return Err(AppError::msg(format!(
            "The bot worked on {default}, the main branch, so nothing was pushed"
        )));
    }
    Ok(())
}

fn target_of(bot: &Bot, trigger: &Trigger) -> Option<String> {
    trigger
        .pull_requests_in
        .clone()
        .filter(|_| bot.commits_work && trigger.proposal.is_none())
}

async fn in_background<T: Send + 'static>(
    task: impl FnOnce() -> Settled<T> + Send + 'static,
) -> Settled<T> {
    blocking(move || Ok(task())).await?
}

async fn end(
    app: &AppHandle,
    bot: &Bot,
    trigger: &Trigger,
    place: Place,
    about: About,
    kept: &mut Vec<String>,
) -> Settled<Option<String>> {
    let project = trigger
        .work_in
        .project_id()
        .and_then(|id| bot.projects.iter().find(|project| project.id == id))
        .map(|project| PathBuf::from(&project.path))
        .ok_or_else(|| AppError::msg("Its project is no longer one of the bot’s projects"))?;
    let commits = bot.commits_work;
    let data = data_dir(app)?;
    let now = chrono::Utc::now().timestamp_millis();
    let ended_at = place.ended_at.unwrap_or(now) / 1000;
    let (settled, record, about) = in_background(move || {
        let record = known(&data, &project, &place)?;
        let settled = settle(&Run::new(&record, ended_at)?, &about, commits)?;
        Ok((settled, record, about))
    })
    .await?;
    *kept = settled.kept;
    let (Some(target), Some(made)) = (target_of(bot, trigger), settled.made) else {
        return Ok(None);
    };
    let known = api::repository(&target).await?;
    if !same_repo(&known.full_name, &target) {
        return Err(AppError::msg(format!(
            "{target} is now {}. Turn the draft pull requests of this trigger off and on again.",
            known.full_name
        ))
        .into());
    }
    refuse_default(&made.branch, &known.default_branch)?;
    let title = match made.subject.trim() {
        "" => about.subject(),
        subject => clip(subject, TITLE_MAX_CHARS),
    };
    let body = about.body(bot);
    if text_has_secret(&title) || text_has_secret(&body) {
        return hold(Hold::SecretInWords);
    }
    // Before the push, so that nothing it sets off on GitHub can start a bot.
    let own = app.state::<OwnPulls>();
    own.remember(app, &target, &made.branch, None)?;
    let address = format!("https://github.com/{target}.git");
    let (made, is_there) = in_background(move || {
        let is_there = send::send(&Run::new(&record, ended_at)?, &made, &address)?;
        Ok((made, is_there))
    })
    .await?;
    if !is_there {
        return Ok(None);
    }
    let draft = api::DraftPull {
        title: &title,
        head: &made.branch,
        base: &known.default_branch,
        body: &body,
    };
    let url = api::open_draft(&target, &draft).await?;
    let number = url
        .rsplit('/')
        .next()
        .and_then(|number| number.parse().ok());
    own.remember(app, &target, &made.branch, number)?;
    Ok(Some(url))
}

// A finished run's branch, as the owner's two switches want it. Never fails: the reply still has to go out.
#[tauri::command]
pub async fn bots_work_end(
    app: AppHandle,
    memory: State<'_, Memory>,
    probe: State<'_, GitProbe>,
    bot_id: String,
    trigger_id: String,
    place: Place,
    about: About,
) -> AppResult<WorkEnd> {
    probe.require().await?;
    let store = super::open_store(&app, &memory)?;
    let bot = blocking(move || store.get(&bot_id)).await?;
    let trigger = bot
        .triggers
        .iter()
        .find(|trigger| trigger.id == trigger_id)
        .ok_or_else(|| AppError::msg("That trigger no longer exists"))?;
    let mut done = WorkEnd::default();
    match end(&app, &bot, trigger, place, about, &mut done.kept).await {
        Ok(pull_request) => done.pull_request = pull_request,
        Err(Stop::Hold(hold)) => done.hold = Some(hold),
        Err(Stop::Error(error)) => done.problem = Some(error.to_string()),
    }
    Ok(done)
}
