use std::fs::File;
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{Duration, Instant};

use super::object::Format;
use crate::automation::outside::clip;
use crate::error::{AppError, AppResult};
use crate::system::process::kill_group;

const FOLDER: &str = "bot-pulls";
const LIMIT: Duration = Duration::from_secs(5 * 60);
// The name the pinned address has in the private repository.
pub const GITHUB: &str = "github";

pub struct Author {
    pub name: String,
    pub email: String,
    // In seconds, as Git counts.
    pub at: i64,
}

// A repository of Mood Code's own, made for one pull request and thrown away after it. Git runs only in here, with no
// settings but those below, and never gets to see a folder an agent can write to.
pub struct Private {
    folder: tempfile::TempDir,
    address: String,
}

type Pairs = Vec<(String, String)>;

fn pair(key: &str, value: &str) -> (String, String) {
    (key.to_string(), value.to_string())
}

fn bytes_of(file: &mut File) -> AppResult<Vec<u8>> {
    file.seek(SeekFrom::Start(0))?;
    let mut bytes = Vec::new();
    file.read_to_end(&mut bytes)?;
    Ok(bytes)
}

fn finish(mut command: Command, name: &str, input: &[u8]) -> AppResult<Vec<u8>> {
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
    if status.success() {
        return bytes_of(&mut out);
    }
    let said = String::from_utf8_lossy(&bytes_of(&mut said)?).into_owned();
    Err(AppError::msg(format!(
        "git {name} failed: {}",
        clip(said.trim(), 500)
    )))
}

fn git() -> Command {
    let mut command = Command::new("git");
    for (name, _) in std::env::vars_os() {
        if name.to_string_lossy().starts_with("GIT_") {
            command.env_remove(name);
        }
    }
    command
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_PAGER", "cat")
        .env("LC_ALL", "C");
    command
}

// The user's own list for every project, from the settings in their home folder and from no project's.
pub fn users_ignore_file() -> Option<PathBuf> {
    let mut command = git();
    command.current_dir(std::env::temp_dir()).args([
        "config",
        "--global",
        "--type=path",
        "--get",
        "core.excludesFile",
    ]);
    if let Ok(path) = finish(command, "config", b"") {
        let path = String::from_utf8(path).ok()?;
        return Some(path.trim_end_matches(['\n', '\r']).into());
    }
    let settings = std::env::var_os("XDG_CONFIG_HOME")
        .filter(|folder| !folder.is_empty())
        .map(PathBuf::from)
        .or_else(|| Some(std::env::home_dir()?.join(".config")))?;
    Some(settings.join("git/ignore"))
}

impl Private {
    pub fn new(data: &Path, format: Format, address: &str) -> AppResult<Self> {
        let parent = data.join(FOLDER);
        std::fs::create_dir_all(&parent)?;
        let made = Self {
            folder: tempfile::Builder::new()
                .prefix("pull-")
                .tempdir_in(parent)?,
            address: address.to_string(),
        };
        for name in ["empty", "files"] {
            std::fs::create_dir(made.at(name))?;
        }
        std::fs::write(made.at("nothing"), "")?;
        let template = format!("--template={}", made.at("empty").display());
        let format = format!("--object-format={}", format.name());
        made.run(&["init", "-q", "--bare", &template, &format])?;
        Ok(made)
    }

    // What a run that was cut off left behind.
    pub fn drop_old(data: &Path) {
        const OLD: Duration = Duration::from_secs(24 * 60 * 60);
        let entries = std::fs::read_dir(data.join(FOLDER));
        for entry in entries.into_iter().flatten().flatten() {
            let age = entry.metadata().and_then(|found| found.modified());
            if age.is_ok_and(|at| at.elapsed().is_ok_and(|age| age > OLD)) {
                let _ = std::fs::remove_dir_all(entry.path());
            }
        }
    }

    pub fn at(&self, name: &str) -> PathBuf {
        self.folder.path().join(name)
    }

    // The settings go through the environment, because `-c` takes a name with "=" in it for another one.
    fn command(&self, more: Pairs) -> Command {
        let mut command = git();
        let nothing = self.at("nothing");
        let mut pairs = vec![
            pair("core.hooksPath", &self.at("empty").to_string_lossy()),
            pair("core.attributesFile", &nothing.to_string_lossy()),
            pair("core.fsmonitor", "false"),
            pair("core.protectHFS", "true"),
            pair("core.protectNTFS", "true"),
            pair("gc.auto", "0"),
            pair("maintenance.auto", "false"),
            pair("protocol.allow", "never"),
            pair(&format!("remote.{GITHUB}.url"), &self.address),
            pair(&format!("remote.{GITHUB}.promisor"), "true"),
            pair(&format!("remote.{GITHUB}.partialclonefilter"), "blob:none"),
        ];
        pairs.extend(more);
        command
            .current_dir(self.folder.path())
            .env("GIT_DIR", self.at("repo"))
            .env("GIT_INDEX_FILE", self.at("index"))
            .env("GIT_CONFIG_GLOBAL", nothing)
            .env("GIT_ATTR_NOSYSTEM", "1")
            .env("GIT_CONFIG_COUNT", pairs.len().to_string());
        for (at, (key, value)) in pairs.iter().enumerate() {
            command
                .env(format!("GIT_CONFIG_KEY_{at}"), key)
                .env(format!("GIT_CONFIG_VALUE_{at}"), value);
        }
        command
    }

    fn offline(&self) -> Command {
        let mut command = self.command(Vec::new());
        command
            .env("GIT_CONFIG_NOSYSTEM", "1")
            .env("GIT_NO_LAZY_FETCH", "1");
        command
    }

    pub fn run(&self, args: &[&str]) -> AppResult<String> {
        self.run_with(args, b"")
    }

    pub fn run_with(&self, args: &[&str], input: &[u8]) -> AppResult<String> {
        let mut command = self.offline();
        command.args(args);
        let out = finish(command, args[0], input)?;
        Ok(String::from_utf8_lossy(&out).into_owned())
    }

    pub fn commit(
        &self,
        tree: &str,
        parent: &str,
        message: &str,
        author: &Author,
    ) -> AppResult<String> {
        let when = format!("@{} +0000", author.at);
        let mut command = self.offline();
        command.args(["commit-tree", tree, "-p", parent, "-F", "-"]);
        for who in ["AUTHOR", "COMMITTER"] {
            command
                .env(format!("GIT_{who}_NAME"), &author.name)
                .env(format!("GIT_{who}_EMAIL"), &author.email)
                .env(format!("GIT_{who}_DATE"), &when);
        }
        let out = finish(command, "commit-tree", message.as_bytes())?;
        Ok(String::from_utf8_lossy(&out).trim().to_string())
    }

    // Reaches the pinned address and nothing else. The system's settings count here: on Windows they say how Git
    // reaches the network.
    pub fn online(&self, args: &[&str], input: &[u8]) -> AppResult<Vec<u8>> {
        let mut command = self.command(vec![
            pair("protocol.https.allow", "always"),
            #[cfg(test)]
            pair("protocol.file.allow", "always"),
            pair("http.followRedirects", "false"),
            // The empty one drops what the computer has set, so only gh is asked.
            pair("credential.helper", ""),
            pair("credential.helper", "!gh auth git-credential"),
        ]);
        command.env("GH_PROMPT_DISABLED", "1").args(args);
        finish(command, args[0], input)
    }
}
