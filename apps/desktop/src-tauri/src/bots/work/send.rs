use super::git::Clean;
use super::scan::{Hold, Settled, Stop, hold, look_through, runs_on_github, text_has_secret};
use super::tree::{Made, Run};
use crate::error::{AppError, AppResult};
use crate::jobs::repo::check_commit;

const COMMITS_MAX: usize = 500;

// Everything GitHub has, by the name it has there.
struct There {
    refs: Vec<(String, String)>,
}

impl There {
    fn ask(clean: &Clean, address: &str) -> AppResult<Self> {
        let list = clean.online(&["ls-remote", "-q", "--refs", address])?;
        let refs: Vec<(String, String)> = list
            .lines()
            .filter_map(|line| line.split_once('\t'))
            .map(|(commit, name)| (commit.to_string(), name.to_string()))
            .collect();
        for (commit, _) in &refs {
            check_commit(commit)?;
        }
        Ok(Self { refs })
    }

    fn branch(&self, branch: &str) -> Option<&str> {
        let name = format!("refs/heads/{branch}");
        self.refs
            .iter()
            .find(|(_, found)| *found == name)
            .map(|(commit, _)| commit.as_str())
    }

    fn tips(&self) -> Vec<String> {
        self.refs.iter().map(|(commit, _)| commit.clone()).collect()
    }
}

// Names Mood Code's own repository after commits that are here, so that only what is missing is fetched.
fn fetch(run: &Run, address: &str) -> AppResult<()> {
    let mut known = run.record.tips.clone();
    known.push(run.record.start.clone());
    let asked = format!("{}\n", known.join("\n"));
    let args = ["cat-file", "--batch-check=%(objectname) %(objecttype)"];
    let names: String = run
        .clean
        .run_with(&args, asked.as_bytes())?
        .lines()
        .filter_map(|line| line.strip_suffix(" commit"))
        .enumerate()
        .map(|(at, commit)| format!("update refs/here/{at} {commit}\n"))
        .collect();
    run.clean
        .run_with(&["update-ref", "--stdin"], names.as_bytes())?;
    run.clean
        .online(&[
            "fetch",
            "-q",
            "--no-tags",
            "--recurse-submodules=no",
            address,
            "+refs/heads/*:refs/there/*",
        ])
        .map(drop)
}

fn check(run: &Run, made: &Made, commits: &[String]) -> Settled<()> {
    if commits.len() > COMMITS_MAX {
        return Err(AppError::msg(format!(
            "The bot made more than {COMMITS_MAX} commits, too many to look through"
        ))
        .into());
    }
    let mut on_github = None;
    for commit in commits {
        let line = run
            .clean
            .line(&["rev-list", "--parents", "--no-walk", commit])?;
        let parents = line.split(' ').count().saturating_sub(1).max(1);
        let diff = |more: &[&str]| {
            let mut args = vec!["diff-tree", "-r", "--root", "-c", "--no-commit-id"];
            let at = more.iter().position(|arg| *arg == "--");
            let (flags, paths) = more.split_at(at.unwrap_or(more.len()));
            args.extend(flags);
            args.push(commit);
            args.extend(paths);
            run.clean.run(&args)
        };
        let files = look_through(run.record, parents, &diff)?;
        let found = files.into_iter().find(|file| runs_on_github(&file.path));
        on_github = on_github.or(found);
        let words = run.clean.run(&["log", "-1", "--format=%B", commit])?;
        if text_has_secret(&words) {
            return hold(Hold::SecretInWords);
        }
    }
    if text_has_secret(&made.branch) {
        return hold(Hold::SecretInWords);
    }
    match on_github {
        Some(file) => hold(Hold::RunsOnGithub { file: file.path }),
        None => Ok(()),
    }
}

// The commits GitHub does not have, when all of them are the run's own.
fn own_commits(run: &Run, made: &Made, tips: &[String]) -> AppResult<Result<Vec<String>, Hold>> {
    if !run.commits(&run.record.start, tips)?.is_empty() {
        return Ok(Err(Hold::StartNotPublished));
    }
    let commits = run.commits(&made.commit, tips)?;
    let names = std::slice::from_ref(&made.branch);
    if commits.is_empty() || run.is_own(names, &made.commit, tips, &commits)? {
        return Ok(Ok(commits));
    }
    Ok(Err(Hold::OtherCommits))
}

// What GitHub has is asked at the pinned address, because any note about it in the project can be made up. Returns
// whether the branch is there now; it is not when the run added nothing to what GitHub had.
pub fn send(run: &Run, made: &Made, address: &str) -> Settled<bool> {
    check_commit(&made.commit)?;
    let branch = &made.branch;
    let there = There::ask(&run.clean, address)?;
    match there.branch(branch) {
        // From a run that was cut off.
        Some(commit) if commit == made.commit => return Ok(true),
        Some(_) => {
            return Err(AppError::msg(format!(
                "GitHub already has a branch named {branch}, so nothing was pushed"
            ))
            .into());
        }
        None => {}
    }
    let mut own = own_commits(run, made, &there.tips())?;
    // GitHub can have moved on to commits this computer has not seen, so ask once more with those at hand.
    if own.is_err() {
        fetch(run, address)?;
        own = own_commits(run, made, &There::ask(&run.clean, address)?.tips())?;
    }
    let commits = own.map_err(Stop::Hold)?;
    if commits.is_empty() {
        return Ok(false);
    }
    check(run, made, &commits)?;
    let what = format!("{}:refs/heads/{branch}", made.commit);
    run.clean.online(&[
        "push",
        "-q",
        "--no-verify",
        "--no-follow-tags",
        "--recurse-submodules=no",
        address,
        &what,
    ])?;
    Ok(true)
}
