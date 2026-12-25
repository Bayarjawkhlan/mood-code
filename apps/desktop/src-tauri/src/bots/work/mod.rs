mod changes;
mod folder;
mod git;
mod ignored;
mod object;
mod publish;
mod record;
mod rules;
#[cfg(test)]
mod tests;

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, State};

use changes::{Look, look};
use git::{Author, Private};
use publish::{Wanted, prepare, push};
use record::Record;
pub use record::{Begun, begin};
pub use rules::text_has_secret;
use rules::{Hold, Settled, Stop, hold};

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
use crate::jobs::work::operation_in;
use crate::memory::Memory;
use crate::user_plugins::text;

const TITLE_MAX_CHARS: usize = 120;
const TEXT_MAX_CHARS: usize = 20_000;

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

// The bot's own words for the pull request. They come from an agent, so they are only ever text in it.
#[derive(Deserialize, Default)]
pub struct Words {
    title: String,
    text: String,
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct About {
    title: String,
    reference: Option<String>,
    url: Option<String>,
    requester: Option<String>,
    words: Option<Words>,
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

    fn title(&self) -> String {
        self.words
            .as_ref()
            .map(|words| text::line(&words.title.replace(['\n', '\t'], " "), TITLE_MAX_CHARS))
            .filter(|title| !title.is_empty())
            .unwrap_or_else(|| clip(&self.subject(), TITLE_MAX_CHARS))
    }

    fn body(&self, name: &str, handle: &str) -> String {
        let mut lines = Vec::new();
        if let Some(words) = &self.words {
            // Without the start of a comment it cannot hide text or forge the mark at the end.
            let said = text::block(&words.text).replace("<!--", "");
            lines.push(clip(said.trim(), TEXT_MAX_CHARS));
        }
        lines.push(format!("Made by {name}, a Mood Code bot."));
        if let Some(url) = self
            .url
            .as_deref()
            .filter(|url| url.starts_with("https://"))
        {
            lines.push(format!("For {url}"));
        }
        if let Some(requester) = field(self.requester.as_deref()) {
            lines.push(format!("Asked for by {requester}."));
        }
        lines.retain(|line| !line.is_empty());
        format!("{}\n\n{MARKER}:{handle} -->", lines.join("\n\n"))
    }
}

fn known(data: &Path, project: &Path, place: &Place) -> Settled<Record> {
    let record = record::load(data, &place.worktree)?;
    match record {
        Some(record) if record.project == project.canonicalize()? => Ok(record),
        _ => hold(Hold::NoRecord),
    }
}

// What the run left, or None when there is nothing to open a pull request for.
fn changed(record: &Record) -> Settled<Option<Look>> {
    if let Some(branch) = record.other_branch() {
        return hold(Hold::OtherBranch { branch });
    }
    if operation_in(&record.git_dir).is_some() {
        return Err(AppError::msg("The bot left a merge or a rebase half done").into());
    }
    let look = look(record, record.format()?)?;
    Ok((!look.changes.is_empty() || !look.nested.is_empty()).then_some(look))
}

#[derive(Serialize, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct WorkEnd {
    pull_request: Option<String>,
    // Files of the worktree that are not in the pull request.
    left_out: Vec<String>,
    // The bot committed although its owner does not want it to.
    has_commits: bool,
    hold: Option<Hold>,
    // For the owner: it can name folders and what Git said.
    problem: Option<String>,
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
    done: &mut WorkEnd,
) -> Settled<()> {
    let project = trigger
        .work_in
        .project_id()
        .and_then(|id| bot.projects.iter().find(|project| project.id == id))
        .map(|project| PathBuf::from(&project.path))
        .ok_or_else(|| AppError::msg("Its project is no longer one of the bot’s projects"))?;
    let target = target_of(bot, trigger);
    if bot.commits_work && target.is_none() {
        return Ok(());
    }
    let data = data_dir(app)?;
    let now = chrono::Utc::now().timestamp_millis();
    let ended_at = place.ended_at.unwrap_or(now) / 1000;
    let folder = data.clone();
    let record = in_background(move || known(&folder, &project, &place)).await;
    let Some(target) = target else {
        done.has_commits = record.is_ok_and(|record| record.has_commits());
        return Ok(());
    };
    let record = record?;
    let (record, found) = in_background(move || {
        let found = changed(&record)?;
        Ok((record, found))
    })
    .await?;
    let Some(mut found) = found else {
        return Ok(());
    };
    let (title, body) = (about.title(), about.body(&bot.name, &bot.handle));
    if text_has_secret(&title) || text_has_secret(&body) || text_has_secret(&about.subject()) {
        return hold(Hold::SecretInWords);
    }
    let known = api::repository(&target).await?;
    if !same_repo(&known.full_name, &target) {
        return Err(AppError::msg(format!(
            "{target} is now {}. Turn the draft pull requests of this trigger off and on again.",
            known.full_name
        ))
        .into());
    }
    let user = api::signed_in_user().await?;
    let (address, handle) = (
        format!("https://github.com/{target}.git"),
        bot.handle.clone(),
    );
    let message = title.clone();
    let (ready, left_out) = in_background(move || {
        Private::drop_old(&data);
        let wanted = Wanted {
            address: &address,
            default_branch: &known.default_branch,
            handle: &handle,
            about: &about.subject(),
            message: &message,
            author: Author {
                email: format!("{}+{}@users.noreply.github.com", user.id, user.login),
                name: user.login,
                at: ended_at,
            },
        };
        let ready = prepare(&data, &record, &mut found, wanted)?;
        Ok((ready, found.left_out))
    })
    .await?;
    done.left_out = left_out;
    let Some(ready) = ready else {
        return Ok(());
    };
    // Before the push, so that nothing it sets off on GitHub can start a bot.
    let own = app.state::<OwnPulls>();
    own.remember(app, &target, &ready.branch, None)?;
    let ready = in_background(move || {
        push(&ready)?;
        Ok(ready)
    })
    .await?;
    let draft = api::DraftPull {
        title: &title,
        head: &ready.branch,
        base: &ready.base,
        body: &body,
    };
    let url = api::open_draft(&target, &draft).await?;
    let number = url
        .rsplit('/')
        .next()
        .and_then(|number| number.parse().ok());
    done.pull_request = Some(url);
    own.remember(app, &target, &ready.branch, number)?;
    Ok(())
}

// Never fails: the reply still has to go out.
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
    match end(&app, &bot, trigger, place, about, &mut done).await {
        Ok(()) => {}
        Err(Stop::Hold(hold)) => done.hold = Some(hold),
        Err(Stop::Error(error)) => done.problem = Some(error.to_string()),
    }
    Ok(done)
}
