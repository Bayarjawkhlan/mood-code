mod changes;
mod folder;
mod git;
mod ignored;
mod object;
mod owners;
mod publish;
mod record;
mod rules;
#[cfg(test)]
mod tests;
mod words;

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

// How the pull request names things. Whoever can read the repository can read these too.
struct Told {
    title: String,
    // The branch is named after it.
    about: String,
    body: String,
}

impl About {
    fn subject(&self) -> Option<String> {
        let title = field(Some(&self.title))?;
        Some(match field(self.reference.as_deref()) {
            Some(reference) if !title.contains(reference.as_str()) => {
                format!("{reference}: {title}")
            }
            _ => title,
        })
    }

    fn told(&self, name: &str, handle: &str, is_public: bool) -> Told {
        let private = words::Private {
            title: &self.title,
            reference: self.reference.as_deref(),
            requester: self.requester.as_deref(),
        };
        // First without the characters nobody sees, or one of them could keep a name from being found.
        let own = |text: String| {
            if is_public {
                private.left_out_of(&text)
            } else {
                text
            }
        };
        let given = self.words.as_ref();
        let title = given
            .map(|words| own(text::block(&words.title)))
            .map(|title| title.split_whitespace().collect::<Vec<_>>().join(" "))
            .filter(|title| !title.is_empty());
        let subject = self.subject().filter(|_| !is_public);
        let nothing_said = || format!("Changes by {name}");
        let reference = self.reference.as_deref().filter(|_| !is_public);
        let about = subject
            .clone()
            .or_else(|| title.clone())
            .unwrap_or_else(nothing_said);
        let title = title.or(subject).unwrap_or_else(nothing_said);
        // The bot's words come last, so that nothing in them can hide who made this.
        let mut lines = vec![format!("Made by {}, a Mood Code bot.", words::plain(name))];
        if !is_public {
            let url = self.url.as_deref().filter(|url| {
                let is_plain = |char: char| char.is_ascii_graphic() && !"<>()[]\"'`".contains(char);
                url.starts_with("https://") && url.chars().all(is_plain)
            });
            lines.extend(url.map(|url| format!("For {url}")));
            let requester = field(self.requester.as_deref());
            lines.extend(requester.map(|who| format!("Asked for by {}.", words::plain(&who))));
        }
        lines.push(format!("{MARKER}:{handle} -->"));
        if let Some(words) = given {
            let said = own(text::block(&words.text));
            lines.push(words::plain(&clip(said.trim(), TEXT_MAX_CHARS)));
        }
        lines.retain(|line| !line.is_empty());
        Told {
            title: words::plain_title(&clip(&title, TITLE_MAX_CHARS), reference),
            about: words::without_ids(&about, reference),
            body: lines.join("\n\n"),
        }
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
    let known = api::repository(&target).await?;
    if !same_repo(&known.full_name, &target) {
        return Err(AppError::msg(format!(
            "{target} is now {}. Turn the draft pull requests of this trigger off and on again.",
            known.full_name
        ))
        .into());
    }
    // Without a clear answer it counts as public.
    let told = about.told(&bot.name, &bot.handle, known.private != Some(true));
    let owners = record.owners.known(record.format()?);
    let all = [&told.title, &told.about, &told.body];
    if all
        .iter()
        .any(|text| text_has_secret(text) || owners.are_in(text.as_bytes()))
    {
        return hold(Hold::SecretInWords);
    }
    let Told { title, about, body } = told;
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
            about: &about,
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
