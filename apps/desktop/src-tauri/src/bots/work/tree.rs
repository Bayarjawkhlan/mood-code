use std::io::Read;

use sha2::{Digest, Sha256};

use super::git::Clean;
use super::record::Record;
use super::scan::{Changed, Hold, Settled, changed, hold, look_through};
use crate::error::{AppError, AppResult};
use crate::jobs::work::operation_in;

const NEW_FILE_MAX_BYTES: u64 = 20 * 1024 * 1024;
const SUBMODULE: &str = "160000";
const LINK: &str = "120000";
pub const TAKEN_BACK: &str = "refs/mood-code/taken-back";

#[derive(Clone, Debug, PartialEq)]
pub struct Made {
    pub branch: String,
    pub commit: String,
    pub subject: String,
}

// One finished run, seen only through its record and a Git of Mood Code's own.
pub struct Run<'a> {
    pub record: &'a Record,
    pub clean: Clean<'a>,
    // When the agent stopped, in seconds. What came later is not its work.
    pub ended_at: i64,
}

fn literal(path: &str) -> String {
    format!(":(top,literal){path}")
}

impl<'a> Run<'a> {
    pub fn new(record: &'a Record, ended_at: i64) -> AppResult<Self> {
        Ok(Self {
            clean: Clean::new(record)?,
            record,
            ended_at,
        })
    }

    // The branch the run ended on, never one that was there before it.
    fn branch(&self) -> Settled<String> {
        let Some(branch) = self.clean.head()? else {
            return Err(AppError::msg("The bot left no branch checked out").into());
        };
        if self
            .record
            .branches
            .iter()
            .any(|known| known.eq_ignore_ascii_case(&branch))
        {
            return hold(Hold::OwnersBranch { branch });
        }
        Ok(branch)
    }

    fn tip(&self, branch: &str) -> AppResult<String> {
        self.clean
            .tip(branch)?
            .ok_or_else(|| AppError::msg("The bot’s branch is gone"))
    }

    fn goes_on_from_start(&self, tip: &str) -> AppResult<bool> {
        let args = ["merge-base", "--is-ancestor", &self.record.start, tip];
        match self.clean.ask(&args, b"")?.code {
            Some(0) => Ok(true),
            Some(1) => Ok(false),
            _ => Err(AppError::msg("The commits of the run cannot be read")),
        }
    }

    // The commits of `tip` that none of `without` has, newest first.
    pub fn commits(&self, tip: &str, without: &[String]) -> AppResult<Vec<String>> {
        let mut input = format!("{tip}\n");
        for commit in without {
            input.push_str(&format!("^{commit}\n"));
        }
        let args = ["rev-list", "--ignore-missing", "--stdin"];
        Ok(self
            .clean
            .run_with(&args, input.as_bytes())?
            .lines()
            .map(str::to_string)
            .collect())
    }

    // Whether these commits, all of `tip` besides `without`, were made by this run: between its start and its end, and
    // on no other branch than those in `names`, neither then nor now.
    pub fn is_own(
        &self,
        names: &[String],
        tip: &str,
        without: &[String],
        commits: &[String],
    ) -> AppResult<bool> {
        let args = ["log", "--no-walk=unsorted", "--stdin", "--format=%ct %at"];
        let times = self
            .clean
            .run_with(&args, format!("{}\n", commits.join("\n")).as_bytes())?;
        let during = self.record.began_at..=self.ended_at;
        let are_in_time = times.lines().all(|line| {
            line.split(' ')
                .all(|at| at.parse().is_ok_and(|at| during.contains(&at)))
        });
        if !are_in_time {
            return Ok(false);
        }
        let mut others = without.to_vec();
        others.extend(self.record.tips.iter().cloned());
        others.extend(
            self.clean
                .branches()?
                .into_iter()
                .filter(|found| found.name != self.record.branch && !names.contains(&found.name))
                .map(|found| found.commit),
        );
        Ok(self.commits(tip, &others)?.len() == commits.len())
    }

    fn untracked(&self) -> AppResult<()> {
        let args = ["ls-files", "--others", "--exclude-standard", "-z"];
        let listed = self.clean.files(&args, b"")?;
        let mut large = Vec::new();
        for path in listed.split('\0').filter(|path| !path.is_empty()) {
            // Git names a folder here only when it is a repository of its own.
            if path.ends_with('/') {
                return Err(AppError::msg(format!(
                    "{path} is a Git repository of its own"
                )));
            }
            let size = std::fs::symlink_metadata(self.record.worktree.join(path))
                .map_or(0, |found| found.len());
            if size > NEW_FILE_MAX_BYTES {
                large.push(path);
            }
        }
        if large.is_empty() {
            return Ok(());
        }
        Err(AppError::msg(format!(
            "A new file is too large to commit: {}",
            large.join(", ")
        )))
    }

    // Git looks into a submodule with another Git, which reads the settings in there, so they are left out of the rest.
    fn submodules(&self, tip: &str) -> AppResult<Vec<String>> {
        let listed = self.clean.run(&["ls-tree", "-r", "-z", tip])?;
        let known: Vec<String> = listed
            .split('\0')
            .filter(|entry| entry.starts_with(SUBMODULE))
            .filter_map(|entry| entry.split_once('\t'))
            .map(|(_, path)| path.to_string())
            .collect();
        if known.is_empty() {
            return Ok(known);
        }
        let mut args = vec![
            "diff-files",
            "--raw",
            "-z",
            "--ignore-submodules=dirty",
            "--",
        ];
        let specs: Vec<String> = known.iter().map(|path| literal(path)).collect();
        args.extend(specs.iter().map(String::as_str));
        let moved = changed(&self.clean.files(&args, b"")?);
        match moved.iter().find(|moved| !moved.is_deleted) {
            Some(moved) => Err(AppError::msg(format!(
                "The submodule {} was changed, which Mood Code does not commit",
                moved.path
            ))),
            None => Ok(known),
        }
    }

    fn add(&self, submodules: &[String]) -> AppResult<()> {
        let mut specs = String::from(":(top)\0");
        for path in submodules {
            specs.push_str(&format!(":(top,exclude,literal){path}\0"));
        }
        let args = ["add", "-A", "--pathspec-from-file=-", "--pathspec-file-nul"];
        self.clean.files(&args, specs.as_bytes()).map(drop)
    }

    // A large file of Git LFS that the run did not touch, whose name in Git is a note about it.
    fn is_same_large_file(&self, tip: &str, path: &str) -> AppResult<Option<String>> {
        let entry = self
            .clean
            .run(&["ls-tree", "-z", "--full-tree", tip, "--", &literal(path)])?;
        let Some((head, _)) = entry.split_once('\t') else {
            return Ok(None);
        };
        let Some(object) = head.split(' ').nth(2) else {
            return Ok(None);
        };
        let size = self.clean.line(&["cat-file", "-s", object])?;
        if size.parse::<u64>().map_or(true, |size| size > 1024) {
            return Ok(None);
        }
        let note = self.clean.run(&["cat-file", "blob", object])?;
        let Some(wanted) = note
            .lines()
            .find_map(|line| line.strip_prefix("oid sha256:"))
        else {
            return Ok(None);
        };
        let mut file = std::fs::File::open(self.record.worktree.join(path))?;
        let mut hash = Sha256::new();
        let mut part = vec![0; 1024 * 1024];
        loop {
            let read = file.read(&mut part)?;
            if read == 0 {
                break;
            }
            hash.update(&part[..read]);
        }
        let found: String = hash
            .finalize()
            .iter()
            .map(|byte| format!("{byte:02x}"))
            .collect();
        Ok((found == wanted).then(|| entry.clone()))
    }

    // A file the repository's attributes send through a program first is not what Git should keep of it.
    fn refuse_filters(&self, tip: &str, files: &[Changed]) -> Settled<()> {
        let paths: Vec<&str> = files
            .iter()
            .filter(|file| !file.is_deleted && ![SUBMODULE, LINK].contains(&file.mode.as_str()))
            .map(|file| file.path.as_str())
            .collect();
        if paths.is_empty() {
            return Ok(());
        }
        let input = format!("{}\0", paths.join("\0"));
        let args = ["check-attr", "-z", "--stdin", "filter"];
        let said = self.clean.files(&args, input.as_bytes())?;
        let said: Vec<&str> = said.split('\0').collect();
        for &[path, _, filter] in said.as_chunks::<3>().0 {
            if ["unspecified", "unset"].contains(&filter) {
                continue;
            }
            let same = match filter {
                "lfs" => self.is_same_large_file(tip, path)?,
                _ => None,
            };
            let Some(same) = same else {
                return hold(Hold::Filter { file: path.into() });
            };
            self.clean
                .files(&["update-index", "-z", "--index-info"], same.as_bytes())?;
        }
        Ok(())
    }

    fn commit_rest(&self, branch: &str, message: &str) -> Settled<()> {
        if operation_in(&self.record.git_dir).is_some() {
            return Err(AppError::msg("The bot left a merge or a rebase half done").into());
        }
        if self.record.setting("core.sparseCheckout") == Some("true") {
            return Err(AppError::msg(
                "The project checks out only some of its files, which Mood Code cannot commit",
            )
            .into());
        }
        let tip = self.tip(branch)?;
        self.clean.files(&["read-tree", &tip], b"")?;
        self.untracked()?;
        self.add(&self.submodules(&tip)?)?;
        let staged = |more: &[&str]| {
            let mut args = vec!["diff-index", "--cached"];
            let at = more.iter().position(|arg| *arg == "--");
            let (flags, paths) = more.split_at(at.unwrap_or(more.len()));
            args.extend(flags);
            args.push(&tip);
            args.extend(paths);
            self.clean.files(&args, b"")
        };
        self.refuse_filters(&tip, &changed(&staged(&["--raw", "-z", "--no-renames"])?))?;
        if look_through(self.record, 1, &staged)?.is_empty() {
            return Ok(());
        }
        if self.record.setting("user.email").is_none() {
            return Err(
                AppError::msg("Git has no name and email for commits on this computer").into(),
            );
        }
        let tree = self.clean.files(&["write-tree"], b"")?;
        let commit = self
            .clean
            .commit(tree.trim(), &tip, message, self.ended_at)?;
        if self.clean.head()?.as_deref() != Some(branch) {
            return Err(AppError::msg("Another branch was checked out in the meantime").into());
        }
        Ok(self.clean.move_branch(branch, &commit, &tip)?)
    }

    // None when nothing was changed.
    pub fn commit(&self, message: &str) -> Settled<Option<Made>> {
        let branch = self.branch()?;
        self.commit_rest(&branch, message)?;
        let commit = self.tip(&branch)?;
        if commit == self.record.start {
            return Ok(None);
        }
        if !self.goes_on_from_start(&commit)? {
            return hold(Hold::OtherCommits);
        }
        let subject =
            self.clean
                .line(&["log", "-1", "--no-show-signature", "--format=%s", &commit])?;
        Ok(Some(Made {
            branch,
            commit,
            subject,
        }))
    }

    // The files stay as they are. Returns where the commits are kept.
    pub fn take_back(&self) -> Settled<Vec<String>> {
        let start = &self.record.start;
        let branch = self.branch()?;
        let mut taken: Vec<(String, String)> = Vec::new();
        let mut names = vec![branch];
        if names[0] != self.record.branch {
            names.push(self.record.branch.clone());
        }
        for name in names.clone() {
            // Nothing is under the old name when the bot renamed the branch.
            let Some(tip) = self.clean.tip(&name)?.filter(|tip| tip != start) else {
                continue;
            };
            let without = [start.clone()];
            let commits = self.commits(&tip, &without)?;
            if !self.goes_on_from_start(&tip)? || !self.is_own(&names, &tip, &without, &commits)? {
                return hold(Hold::OtherCommits);
            }
            taken.push((name, tip));
        }
        if taken.is_empty() {
            return Ok(Vec::new());
        }
        if operation_in(&self.record.git_dir).is_some() {
            return Err(AppError::msg("The bot left a merge or a rebase half done").into());
        }
        self.clean.files(&["read-tree", start], b"")?;
        let mut kept = Vec::new();
        for (name, tip) in taken {
            let reference = format!("{TAKEN_BACK}/{}", &tip[..12]);
            self.clean.keep(&reference, &tip)?;
            self.clean.move_branch(&name, start, &tip)?;
            kept.push(reference);
        }
        Ok(kept)
    }
}
