use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

use super::events::{GithubEvent, Happening, same_repo};
use crate::error::{AppError, AppResult};
use crate::workspace::fs::write_atomic;

const FILE: &str = "bot-pull-requests.json";
const KEPT_MAX: usize = 2_000;

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
struct Pushed {
    repo: String,
    branch: String,
    // Known once the pull request is open.
    number: Option<u64>,
}

// The branches Mood Code pushed for bots. The mark in a pull request's text can be edited away; this cannot.
#[derive(Default)]
pub struct OwnPulls {
    kept: Mutex<Option<Vec<Pushed>>>,
}

fn load(path: &Path) -> AppResult<Vec<Pushed>> {
    match std::fs::read(path) {
        Ok(bytes) => Ok(serde_json::from_slice(&bytes)?),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(Vec::new()),
        Err(error) => Err(error.into()),
    }
}

fn is_from(pushed: &Pushed, happening: &Happening) -> bool {
    // A comment is somebody's own words, and one Mood Code wrote carries the mark.
    let is_comment = happening.event == GithubEvent::Mentioned && !happening.key.starts_with("ib:");
    let is_number =
        happening.is_pr && happening.number.is_some() && happening.number == pushed.number;
    let is_branch = happening.head.as_deref() == Some(pushed.branch.as_str());
    !is_comment && same_repo(&pushed.repo, &happening.repo) && (is_number || is_branch)
}

impl OwnPulls {
    fn with<T>(
        &self,
        path: &Path,
        task: impl FnOnce(&mut Vec<Pushed>) -> AppResult<T>,
    ) -> AppResult<T> {
        let mut kept = self
            .kept
            .lock()
            .map_err(|_| AppError::msg("The list of the bots’ pull requests is unavailable"))?;
        let mut list = match kept.take() {
            Some(list) => list,
            None => load(path)?,
        };
        let result = task(&mut list);
        *kept = Some(list);
        result
    }

    fn remember_in(
        &self,
        path: &Path,
        repo: &str,
        branch: &str,
        number: Option<u64>,
    ) -> AppResult<()> {
        self.with(path, |list| {
            let known = list
                .iter()
                .position(|pushed| same_repo(&pushed.repo, repo) && pushed.branch == branch);
            let known = known.map(|at| list.remove(at));
            list.push(Pushed {
                repo: repo.to_string(),
                branch: branch.to_string(),
                number: number.or(known.and_then(|known| known.number)),
            });
            let over = list.len().saturating_sub(KEPT_MAX);
            list.drain(..over);
            write_atomic(path, &serde_json::to_vec(list)?)
        })
    }

    pub fn remember(
        &self,
        app: &AppHandle,
        repo: &str,
        branch: &str,
        number: Option<u64>,
    ) -> AppResult<()> {
        self.remember_in(&path_of(app)?, repo, branch, number)
    }

    fn caused_in(&self, path: &Path, happening: &Happening) -> AppResult<bool> {
        self.with(path, |list| {
            Ok(list.iter().any(|pushed| is_from(pushed, happening)))
        })
    }
}

fn path_of(app: &AppHandle) -> AppResult<PathBuf> {
    Ok(crate::app::store::data_dir(app)?.join(FILE))
}

pub fn caused(app: &AppHandle, happening: &Happening) -> AppResult<bool> {
    app.state::<OwnPulls>().caused_in(&path_of(app)?, happening)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn happening(event: GithubEvent, number: u64) -> Happening {
        let mut happening = Happening::sample(event, "RS/cors", 5);
        happening.number = Some(number);
        happening.head = Some("other".into());
        happening
    }

    #[test]
    fn what_a_bots_pull_request_brings_is_known_without_the_mark_and_after_a_restart() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join(FILE);
        let own = OwnPulls::default();
        own.remember_in(&path, "rs/cors", "bot/eng-12", None)
            .unwrap();
        let mut run = Happening::sample(GithubEvent::CiFailed, "rs/cors", 5);
        run.head = Some("bot/eng-12".into());
        assert!(own.caused_in(&path, &run).unwrap());
        own.remember_in(&path, "rs/cors", "bot/eng-12", Some(7))
            .unwrap();
        let own = OwnPulls::default();
        for event in [
            GithubEvent::PullRequestOpened,
            GithubEvent::PullRequestReady,
            GithubEvent::PullRequestMerged,
            GithubEvent::ReviewRequested,
        ] {
            assert!(own.caused_in(&path, &happening(event, 7)).unwrap());
            assert!(!own.caused_in(&path, &happening(event, 8)).unwrap());
        }
        let mut words = happening(GithubEvent::Mentioned, 7);
        words.key = "ib:1".into();
        assert!(own.caused_in(&path, &words).unwrap());
        words.key = "c:1".into();
        assert!(!own.caused_in(&path, &words).unwrap());
        let mut elsewhere = happening(GithubEvent::PullRequestOpened, 7);
        elsewhere.repo = "rs/other".into();
        assert!(!own.caused_in(&path, &elsewhere).unwrap());
    }
}
