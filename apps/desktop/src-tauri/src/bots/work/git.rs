use std::fs::File;
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{Duration, Instant};

use super::record::{Record, whole};
use crate::automation::outside::clip;
use crate::error::{AppError, AppResult};
use crate::system::process::kill_group;

const LIMIT: Duration = Duration::from_secs(5 * 60);
const NOTHING: &[u8] = b"";

// Git run on what an agent left behind. A repository's settings can name programs (hooks, filters, `core.fsmonitor`,
// diff and merge drivers), so files are read and commits are made in a repository of Mood Code's own. It borrows the
// project's objects and gets only the settings in the record, none of which can name a program.
pub struct Clean<'a> {
    folder: tempfile::TempDir,
    record: &'a Record,
}

pub struct Ran {
    pub code: Option<i32>,
    pub out: String,
    said: String,
}

pub struct Branch {
    pub name: String,
    pub commit: String,
}

type Pairs = Vec<(String, String)>;

fn pair(key: &str, value: &str) -> (String, String) {
    (key.to_string(), value.to_string())
}

fn text_of(file: &mut File) -> AppResult<String> {
    file.seek(SeekFrom::Start(0))?;
    let mut bytes = Vec::new();
    file.read_to_end(&mut bytes)?;
    Ok(String::from_utf8_lossy(&bytes).into_owned())
}

fn finish(mut command: Command, input: &[u8]) -> AppResult<Ran> {
    let mut stdin = tempfile::tempfile()?;
    stdin.write_all(input)?;
    stdin.seek(SeekFrom::Start(0))?;
    let mut out = tempfile::tempfile()?;
    let mut said = tempfile::tempfile()?;
    command
        .stdin(stdin)
        .stdout(out.try_clone()?)
        .stderr(said.try_clone()?);
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        command.process_group(0);
    }
    let mut child = command
        .spawn()
        .map_err(|error| AppError::msg(format!("Could not run git: {error}")))?;
    let until = Instant::now() + LIMIT;
    let mut pause = Duration::from_millis(2);
    let status = loop {
        if let Some(status) = child.try_wait()? {
            break status;
        }
        if Instant::now() > until {
            kill_group(Some(child.id()));
            let _ = child.wait();
            return Err(AppError::msg("Git took too long to answer"));
        }
        std::thread::sleep(pause);
        pause = (pause * 2).min(Duration::from_millis(50));
    };
    Ok(Ran {
        code: status.code(),
        out: text_of(&mut out)?,
        said: text_of(&mut said)?,
    })
}

fn done(ran: Ran, args: &[&str]) -> AppResult<String> {
    if ran.code == Some(0) {
        return Ok(ran.out);
    }
    Err(AppError::msg(format!(
        "git {} failed: {}",
        args[0],
        clip(ran.said.trim(), 500)
    )))
}

impl<'a> Clean<'a> {
    pub fn new(record: &'a Record) -> AppResult<Self> {
        let clean = Self {
            folder: tempfile::tempdir()?,
            record,
        };
        std::fs::create_dir(clean.at("empty"))?;
        std::fs::write(clean.at("settings"), "")?;
        let format = if record.start.len() == 64 {
            "--object-format=sha256"
        } else {
            "--object-format=sha1"
        };
        let template = format!("--template={}", clean.at("empty").display());
        let repo = clean.at("repo");
        let mut init = clean.command(Vec::new());
        init.args(["init", "-q", "--bare", &template, format])
            .arg(&repo);
        done(finish(init, NOTHING)?, &["init"])?;
        let objects = record.common_dir.join("objects");
        let objects = objects
            .to_str()
            .filter(|path| !path.contains('\n') && !path.starts_with('"'))
            .ok_or_else(|| AppError::msg("The project’s folder has a name Git cannot take here"))?;
        let info = repo.join("info");
        std::fs::create_dir_all(&info)?;
        std::fs::create_dir_all(repo.join("objects/info"))?;
        std::fs::write(repo.join("objects/info/alternates"), format!("{objects}\n"))?;
        let kept = [
            (repo.join("shallow"), &record.shallow),
            (info.join("exclude"), &record.excludes),
            (info.join("attributes"), &record.attributes),
        ];
        for (path, text) in kept {
            if let Some(text) = text {
                std::fs::write(path, text)?;
            }
        }
        Ok(clean)
    }

    fn at(&self, name: &str) -> PathBuf {
        self.folder.path().join(name)
    }

    pub fn index(&self) -> PathBuf {
        self.at("index")
    }

    // The settings go through the environment, because `-c` takes a name with "=" in it for another one.
    fn command(&self, more: Pairs) -> Command {
        let mut command = Command::new("git");
        for (name, _) in std::env::vars_os() {
            if name.to_string_lossy().starts_with("GIT_") {
                command.env_remove(name);
            }
        }
        let mut pairs = vec![
            pair("core.hooksPath", &self.at("empty").to_string_lossy()),
            pair("core.fsmonitor", "false"),
            pair("core.commitGraph", "false"),
            pair("core.multiPackIndex", "false"),
            pair("core.alternateRefsCommand", "true"),
            pair("gc.auto", "0"),
            pair("maintenance.auto", "false"),
        ];
        pairs.extend(more);
        command
            .current_dir(self.folder.path())
            .env("GIT_CONFIG_GLOBAL", self.at("settings"))
            .env("GIT_CONFIG_NOSYSTEM", "1")
            .env("GIT_ATTR_NOSYSTEM", "1")
            .env("GIT_NO_REPLACE_OBJECTS", "1")
            .env("GIT_NO_LAZY_FETCH", "1")
            .env("GIT_TERMINAL_PROMPT", "0")
            .env("GIT_PAGER", "cat")
            .env("LC_ALL", "C")
            .env("GIT_CONFIG_COUNT", pairs.len().to_string());
        for (at, (key, value)) in pairs.iter().enumerate() {
            command
                .env(format!("GIT_CONFIG_KEY_{at}"), key)
                .env(format!("GIT_CONFIG_VALUE_{at}"), value);
        }
        command
    }

    fn own(&self, more: Pairs) -> Command {
        let mut command = self.command(more);
        command.env("GIT_DIR", self.at("repo"));
        command
    }

    pub fn ask(&self, args: &[&str], input: &[u8]) -> AppResult<Ran> {
        let mut command = self.own(Vec::new());
        command.args(args);
        finish(command, input)
    }

    pub fn run(&self, args: &[&str]) -> AppResult<String> {
        self.run_with(args, NOTHING)
    }

    pub fn run_with(&self, args: &[&str], input: &[u8]) -> AppResult<String> {
        done(self.ask(args, input)?, args)
    }

    pub fn line(&self, args: &[&str]) -> AppResult<String> {
        Ok(self.run(args)?.trim_end_matches(['\n', '\r']).to_string())
    }

    // On the files of the worktree, with an index of its own. New objects go where the project finds them.
    pub fn files(&self, args: &[&str], input: &[u8]) -> AppResult<String> {
        let mut command = self.own(self.record.settings.clone());
        command
            .current_dir(&self.record.worktree)
            .env("GIT_WORK_TREE", &self.record.worktree)
            .env("GIT_INDEX_FILE", self.index())
            .env(
                "GIT_OBJECT_DIRECTORY",
                self.record.common_dir.join("objects"),
            )
            .args(args);
        done(finish(command, input)?, args)
    }

    pub fn commit(&self, tree: &str, parent: &str, message: &str, at: i64) -> AppResult<String> {
        let args = ["commit-tree", tree, "-p", parent, "-F", "-"];
        let when = format!("@{at} {}", chrono::Local::now().format("%z"));
        let mut command = self.own(self.record.settings.clone());
        command
            .env(
                "GIT_OBJECT_DIRECTORY",
                self.record.common_dir.join("objects"),
            )
            .env("GIT_AUTHOR_DATE", &when)
            .env("GIT_COMMITTER_DATE", &when)
            .args(args);
        Ok(done(finish(command, message.as_bytes())?, &args)?
            .trim()
            .to_string())
    }

    // The system's settings count here: on Windows they say how Git reaches the network.
    pub fn online(&self, args: &[&str]) -> AppResult<String> {
        let mut command = self.own(vec![
            // The empty one drops what the computer has set, so only gh is asked.
            pair("credential.helper", ""),
            pair("credential.helper", "!gh auth git-credential"),
        ]);
        command
            .env_remove("GIT_CONFIG_NOSYSTEM")
            .env("GH_PROMPT_DISABLED", "1")
            .args(args);
        done(finish(command, NOTHING)?, args)
    }

    // Git finds the branches through this file and lets no variable overrule it.
    fn check_folder(&self) -> AppResult<()> {
        let (own, shared) = (&self.record.git_dir, &self.record.common_dir);
        let leads_to = std::fs::read_to_string(own.join("commondir"))
            .ok()
            .and_then(|text| whole(&own.join(text.trim_end())).ok());
        if leads_to.as_ref() == Some(shared) && !shared.join("commondir").exists() {
            return Ok(());
        }
        Err(AppError::msg("The Git folder of the worktree was changed"))
    }

    // The project's own repository, for its branches alone: nothing here reads a file of the worktree. Its settings are
    // read by Git, and of those only a hook can name a program for these commands.
    fn project(&self, args: &[&str]) -> AppResult<Ran> {
        self.check_folder()?;
        let command = |more: Pairs| {
            let mut command = self.command(more);
            command
                .env("GIT_DIR", &self.record.git_dir)
                .env("GIT_COMMON_DIR", &self.record.common_dir);
            command
        };
        let mut hooks = command(Vec::new());
        hooks.args(["config", "--name-only", "-z", "--get-regexp", r"^hook\."]);
        let hooks = finish(hooks, NOTHING)?;
        if !matches!(hooks.code, Some(0 | 1)) {
            return Err(AppError::msg("The project’s Git settings cannot be read"));
        }
        let mut names: Vec<&str> = hooks
            .out
            .split('\0')
            .filter_map(|key| key.rsplit_once('.').map(|(name, _)| name))
            .collect();
        names.dedup();
        let off = names
            .iter()
            .map(|name| pair(&format!("{name}.enabled"), "false"))
            .collect();
        let mut command = command(off);
        command.args(args);
        finish(command, NOTHING)
    }

    // None when no branch is checked out in the worktree.
    pub fn head(&self) -> AppResult<Option<String>> {
        let args = ["symbolic-ref", "-q", "HEAD"];
        let ran = self.project(&args)?;
        if ran.code == Some(1) {
            return Ok(None);
        }
        let head = done(ran, &args)?;
        Ok(head
            .trim_end()
            .strip_prefix("refs/heads/")
            .filter(|name| !name.starts_with('-'))
            .map(str::to_string))
    }

    fn refs(&self, under: &str) -> AppResult<Vec<Branch>> {
        let args = ["for-each-ref", "--format=%(objectname) %(refname)", under];
        Ok(done(self.project(&args)?, &args)?
            .lines()
            .filter_map(|line| {
                let (commit, name) = line.split_once(' ')?;
                Some(Branch {
                    name: name.strip_prefix("refs/heads/").unwrap_or(name).into(),
                    commit: commit.into(),
                })
            })
            .collect())
    }

    // Those of the project and those it knows from its remotes.
    pub fn branches(&self) -> AppResult<Vec<Branch>> {
        let mut found = self.refs("refs/heads/")?;
        found.extend(self.refs("refs/remotes/")?);
        Ok(found)
    }

    pub fn tip(&self, branch: &str) -> AppResult<Option<String>> {
        let found = self.refs(&format!("refs/heads/{branch}"))?;
        Ok(found
            .into_iter()
            .find(|found| found.name == branch)
            .map(|found| found.commit))
    }

    pub fn keep(&self, name: &str, commit: &str) -> AppResult<()> {
        let args = ["update-ref", "--no-deref", name, commit];
        done(self.project(&args)?, &args).map(drop)
    }

    // Moves the branch only from `old`. The index follows when it is the one checked out in the worktree.
    pub fn move_branch(&self, branch: &str, new: &str, old: &str) -> AppResult<()> {
        let is_out = self.head()?.as_deref() == Some(branch);
        let index = is_out
            .then(|| Lock::take(&self.record.git_dir))
            .transpose()?;
        let name = format!("refs/heads/{branch}");
        let args = [
            "update-ref",
            "--no-deref",
            "-m",
            "Mood Code",
            &name,
            new,
            old,
        ];
        done(self.project(&args)?, &args)?;
        match index {
            Some(index) => index.replace(&self.index()),
            None => Ok(()),
        }
    }
}

// Git's own way to say that somebody is writing the index.
struct Lock {
    path: PathBuf,
    index: PathBuf,
    is_done: bool,
}

impl Lock {
    fn take(git_dir: &Path) -> AppResult<Self> {
        let path = git_dir.join("index.lock");
        File::options()
            .write(true)
            .create_new(true)
            .open(&path)
            .map_err(|_| AppError::msg("Another Git command is still running in the worktree"))?;
        Ok(Self {
            path,
            index: git_dir.join("index"),
            is_done: false,
        })
    }

    fn replace(mut self, with: &Path) -> AppResult<()> {
        std::fs::copy(with, &self.path)?;
        std::fs::rename(&self.path, &self.index)?;
        self.is_done = true;
        Ok(())
    }
}

impl Drop for Lock {
    fn drop(&mut self) {
        if !self.is_done {
            let _ = std::fs::remove_file(&self.path);
        }
    }
}
