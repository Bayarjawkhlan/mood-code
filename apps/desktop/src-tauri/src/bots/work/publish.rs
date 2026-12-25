use std::collections::{BTreeMap, HashMap};
use std::path::Path;

use unicode_normalization::UnicodeNormalization;
use unicode_normalization::char::is_combining_mark;

use super::changes::{Look, Put, is_under};
use super::git::{Author, GITHUB, Private};
use super::object::{Format, Mode, with_unix_lines};
use super::owners::Known;
use super::record::Record;
use super::rules::{Hold, Settled, hold, is_private, leads_out, runs_on_github, secret_lines};
use crate::error::{AppError, AppResult};

const SLUG_MAX_CHARS: usize = 48;
const NAMES_MAX: usize = 100;
const SUBMODULE: &str = "160000";

pub struct Wanted<'a> {
    pub address: &'a str,
    pub default_branch: &'a str,
    pub handle: &'a str,
    // What the branch is named after.
    pub about: &'a str,
    pub message: &'a str,
    pub author: Author,
}

// One commit on top of the start of the run, ready to go to a branch that is not on GitHub yet.
pub struct Ready {
    private: Private,
    pub commit: String,
    pub branch: String,
    pub base: String,
    // From a run that was cut off after the push.
    is_there: bool,
}

struct Entry {
    mode: String,
    id: String,
}

fn slug(text: &str) -> String {
    let plain: String = text
        .replace('ß', "ss")
        .nfkd()
        .filter(|char| !is_combining_mark(*char))
        .map(|char| {
            if char.is_ascii_alphanumeric() {
                char.to_ascii_lowercase()
            } else {
                '-'
            }
        })
        .collect();
    let parts: Vec<&str> = plain.split('-').filter(|part| !part.is_empty()).collect();
    let mut slug = String::new();
    for part in parts {
        if !slug.is_empty() && slug.len() + 1 + part.len() > SLUG_MAX_CHARS {
            break;
        }
        if !slug.is_empty() {
            slug.push('-');
        }
        slug.push_str(&part[..part.len().min(SLUG_MAX_CHARS)]);
    }
    if slug.is_empty() { "work".into() } else { slug }
}

struct Heads(BTreeMap<String, String>);

impl Heads {
    fn ask(private: &Private) -> AppResult<Self> {
        let list = private.online(&["ls-remote", "-q", "--heads", GITHUB], b"")?;
        let mut heads = BTreeMap::new();
        for line in String::from_utf8_lossy(&list).lines() {
            let head = line.split_once('\t').and_then(|(commit, name)| {
                Format::of(commit)?;
                Some((name.strip_prefix("refs/heads/")?, commit))
            });
            let Some((name, commit)) = head else {
                return Err(AppError::msg(
                    "GitHub sent a list of branches Mood Code cannot read",
                ));
            };
            heads.insert(name.to_string(), commit.to_string());
        }
        Ok(Self(heads))
    }

    fn contain<'a>(
        private: &Private,
        tips: impl Iterator<Item = &'a String>,
        commit: &str,
    ) -> AppResult<bool> {
        let mut input = format!("{commit}\n");
        for tip in tips {
            input.push_str(&format!("^{tip}\n"));
        }
        let missing = private.run_with(&["rev-list", "-n", "1", "--stdin"], input.as_bytes())?;
        Ok(missing.trim().is_empty())
    }

    // The branch the pull request goes into: the main one, unless the run began on another.
    fn base(&self, private: &Private, start: &str, default: &str) -> AppResult<String> {
        let first = self.0.get_key_value(default);
        let same = self.0.iter().filter(|(_, tip)| *tip == start);
        for (name, tip) in first.into_iter().chain(same).chain(&self.0) {
            if Self::contain(private, std::iter::once(tip), start)? {
                return Ok(name.clone());
            }
        }
        Err(AppError::msg("The start of the run is on no branch"))
    }
}

// Proves that the start is on a branch of the pinned repository. Everything comes from there, so no note in the
// project counts, and neither does a commit GitHub would hand out without showing it on a branch.
fn published_start(private: &Private, start: &str) -> Settled<Heads> {
    let heads = Heads::ask(private)?;
    let mut tips: Vec<&str> = heads.0.values().map(String::as_str).collect();
    tips.sort_unstable();
    tips.dedup();
    if tips.is_empty() {
        return hold(Hold::StartNotPublished);
    }
    let fetch = [
        "fetch",
        "-q",
        "--no-tags",
        "--no-write-fetch-head",
        "--recurse-submodules=no",
        // Commits only: their history is all this needs.
        "--filter=tree:0",
        "--stdin",
        GITHUB,
    ];
    private.online(&fetch, format!("{}\n", tips.join("\n")).as_bytes())?;
    let asked = format!("{start}\n");
    let known = private.run_with(&["cat-file", "--batch-check"], asked.as_bytes())?;
    if known.split(' ').nth(1) != Some("commit")
        || !Heads::contain(private, heads.0.values(), start)?
    {
        return hold(Hold::StartNotPublished);
    }
    Ok(heads)
}

fn files_at(private: &Private, start: &str) -> AppResult<HashMap<String, Entry>> {
    let unreadable = || AppError::msg("The files on GitHub cannot be read");
    let listed = private.online(&["ls-tree", "-r", "-z", "--full-tree", start], b"")?;
    let mut files = HashMap::new();
    for line in listed
        .split(|byte| *byte == 0)
        .filter(|line| !line.is_empty())
    {
        // A name that is no text cannot be one the run changed: reading the worktree stops at those.
        let Ok(line) = std::str::from_utf8(line) else {
            continue;
        };
        let (head, path) = line.split_once('\t').ok_or_else(unreadable)?;
        let parts: Vec<&str> = head.split(' ').collect();
        let &[mode, _, id] = parts.as_slice() else {
            return Err(unreadable());
        };
        let entry = Entry {
            mode: mode.to_string(),
            id: id.to_string(),
        };
        files.insert(path.to_string(), entry);
    }
    Ok(files)
}

// The changes as they go on top of the start: only files that are in it or new, with the start's own modes and line
// ends where the checkout had changed those.
fn on_top(
    record: &Record,
    files: &HashMap<String, Entry>,
    look: &mut Look,
    format: Format,
) -> Settled<BTreeMap<String, Option<Put>>> {
    let submodules: Vec<&str> = files
        .iter()
        .filter(|(_, entry)| entry.mode == SUBMODULE)
        .map(|(path, _)| path.as_str())
        .collect();
    let inside = |path: &str| submodules.iter().find(|folder| is_under(path, folder));
    for folder in std::mem::take(&mut look.nested) {
        if inside(&folder).is_none() {
            return hold(Hold::Nested { folder });
        }
        look.leave_out(&folder);
    }
    let converts = record.files.iter().any(|(path, was)| {
        was.unix.is_some() && files.get(path).map(|entry| &entry.id) == was.unix.as_ref()
    });
    let unix = |mut put: Put| {
        if put.mode != Mode::Link {
            put.bytes = with_unix_lines(&put.bytes).unwrap_or(put.bytes);
        }
        put
    };
    let mut changes = BTreeMap::new();
    for (path, put) in std::mem::take(&mut look.changes) {
        if let Some(folder) = inside(&path) {
            if *folder == path {
                return hold(Hold::Nested { folder: path });
            }
            look.leave_out(&path);
            continue;
        }
        let was = record.files.get(&path);
        let Some(entry) = files.get(&path) else {
            match (put, was) {
                // It was here before the run and GitHub does not have it, so it is the owner's own.
                (Some(_), Some(_)) => look.leave_out(&path),
                (Some(put), None) => {
                    changes.insert(path, Some(if converts { unix(put) } else { put }));
                }
                (None, _) => {}
            }
            continue;
        };
        let Some(mut put) = put else {
            changes.insert(path, None);
            continue;
        };
        if let Some(was) = was {
            if was.id != entry.id {
                if was.unix.as_ref() != Some(&entry.id) {
                    return hold(Hold::Filter { file: path });
                }
                put = unix(put);
            }
            if put.mode == was.mode
                && let Some(mode) = Mode::of(&entry.mode)
            {
                put.mode = mode;
            }
        }
        if put.mode.text() != entry.mode || format.id(&put.bytes) != entry.id {
            changes.insert(path, Some(put));
        }
    }
    Ok(changes)
}

fn check(
    private: &Private,
    owners: &Known,
    files: &HashMap<String, Entry>,
    changes: &BTreeMap<String, Option<Put>>,
) -> Settled<()> {
    if let Some(path) = changes.keys().find(|path| runs_on_github(path)) {
        return hold(Hold::RunsOnGithub { file: path.clone() });
    }
    for (path, put) in changes {
        let Some(put) = put else { continue };
        let file = || path.clone();
        if is_private(path) {
            return hold(Hold::Secret { file: file() });
        }
        if put.mode == Mode::Link && leads_out(path, &String::from_utf8_lossy(&put.bytes)) {
            return hold(Hold::NotPlain { file: file() });
        }
        if owners.are_in(path.as_bytes()) {
            return hold(Hold::OwnersFile { file: file() });
        }
        let is_owners = owners.are_in(&put.bytes);
        let mut found = secret_lines(path, &put.bytes);
        if found.is_empty() && !is_owners {
            continue;
        }
        // What GitHub has already gives nothing away.
        let before = match files.get(path) {
            Some(entry) => private.online(&["cat-file", "blob", &entry.id], b"")?,
            None => Vec::new(),
        };
        if is_owners && owners.are_new_in(&put.bytes, &before) {
            return hold(Hold::OwnersFile { file: file() });
        }
        let before = secret_lines(path, &before);
        found.retain(|line| !before.contains(line));
        if !found.is_empty() {
            return hold(Hold::Secret { file: file() });
        }
    }
    Ok(())
}

// A file the repository sends through a program first is not what Git should keep of it.
fn refuse_filters(
    private: &Private,
    files: &HashMap<String, Entry>,
    changes: &BTreeMap<String, Option<Put>>,
) -> Settled<()> {
    let names = |path: &str| path.rsplit('/').next() == Some(".gitattributes");
    // Git takes a list it does not have for an empty one, so they are fetched before it is asked.
    for (_, entry) in files.iter().filter(|(path, _)| names(path)) {
        private.online(&["cat-file", "blob", &entry.id], b"")?;
    }
    let mut input = String::new();
    for (path, put) in changes {
        if put.as_ref().is_some_and(|put| put.mode != Mode::Link) {
            input.push_str(path);
            input.push('\0');
        }
    }
    let args = ["check-attr", "--cached", "-z", "--stdin", "filter"];
    let said = private.run_with(&args, input.as_bytes())?;
    let said: Vec<&str> = said.split('\0').collect();
    match said
        .as_chunks::<3>()
        .0
        .iter()
        .find(|[_, _, filter]| !["unspecified", "unset"].contains(filter))
    {
        Some([path, _, _]) => hold(Hold::Filter {
            file: (*path).to_string(),
        }),
        None => Ok(()),
    }
}

// Lays the changes on the start in the index and names the tree.
fn tree_of(
    private: &Private,
    start: &str,
    format: Format,
    files: &HashMap<String, Entry>,
    changes: &BTreeMap<String, Option<Put>>,
) -> Settled<String> {
    let mut paths = String::new();
    let mut gone = String::new();
    let mut there = String::new();
    let mut ids = Vec::new();
    for (at, (path, put)) in changes.iter().enumerate() {
        match put {
            Some(put) => {
                let file = private.at("files").join(at.to_string());
                std::fs::write(&file, &put.bytes)?;
                paths.push_str(&format!("files/{at}\n"));
                let id = format.id(&put.bytes);
                there.push_str(&format!("{} {id}\t{path}\0", put.mode.text()));
                ids.push(id);
            }
            None => gone.push_str(&format!("0 {}\t{path}\0", format.nothing())),
        }
    }
    let args = ["hash-object", "-w", "--no-filters", "--stdin-paths"];
    let kept = private.run_with(&args, paths.as_bytes())?;
    if !kept.lines().eq(&ids) {
        return Err(AppError::msg("Git did not keep the files as they were checked").into());
    }
    private.run(&["read-tree", start])?;
    // First what is gone, so that a folder can take the place of a file.
    let entries = format!("{gone}{there}");
    private.run_with(&["update-index", "-z", "--index-info"], entries.as_bytes())?;
    refuse_filters(private, files, changes)?;
    // Blobs of the start that nobody changed stay on GitHub.
    let tree = private.run(&["write-tree", "--missing-ok"])?;
    Ok(tree.trim().to_string())
}

// Git's own word on what the commit changes has to be what was checked, file by file.
fn confirm(
    private: &Private,
    start: &str,
    commit: &str,
    format: Format,
    changes: &BTreeMap<String, Option<Put>>,
) -> AppResult<()> {
    let args = [
        "diff-tree",
        "-r",
        "-z",
        "--raw",
        "--no-renames",
        start,
        commit,
    ];
    let raw = private.run(&args)?;
    let parts: Vec<&str> = raw.split('\0').collect();
    let mut found = Vec::new();
    for [head, path] in parts.as_chunks::<2>().0 {
        let head: Vec<&str> = head.split(' ').collect();
        if let [_, mode, _, id, _] = head.as_slice() {
            found.push((path.to_string(), (*mode).to_string(), (*id).to_string()));
        }
    }
    let mut wanted: Vec<_> = changes
        .iter()
        .map(|(path, put)| match put {
            Some(put) => (
                path.clone(),
                put.mode.text().to_string(),
                format.id(&put.bytes),
            ),
            None => (path.clone(), "000000".to_string(), format.nothing()),
        })
        .collect();
    found.sort();
    wanted.sort();
    if found == wanted {
        return Ok(());
    }
    Err(AppError::msg("The commit is not what Mood Code checked"))
}

// None when nothing of the run's changes is new to GitHub.
pub fn prepare(
    data: &Path,
    record: &Record,
    look: &mut Look,
    wanted: Wanted,
) -> Settled<Option<Ready>> {
    let format = record.format()?;
    let start = &record.start;
    let private = Private::new(data, format, wanted.address)?;
    let heads = published_start(&private, start)?;
    let files = files_at(&private, start)?;
    let changes = on_top(record, &files, look, format)?;
    if changes.is_empty() {
        return Ok(None);
    }
    check(&private, &record.owners.known(format), &files, &changes)?;
    let tree = tree_of(&private, start, format, &files, &changes)?;
    let commit = private.commit(&tree, start, wanted.message, &wanted.author)?;
    confirm(&private, start, &commit, format, &changes)?;
    let base = heads.base(&private, start, wanted.default_branch)?;
    let name = format!("bot/{}/{}", slug(wanted.handle), slug(wanted.about));
    let names = std::iter::once(name.clone()).chain((2..=NAMES_MAX).map(|n| format!("{name}-{n}")));
    for branch in names {
        let there = heads.0.get(&branch);
        if there.is_none() || there == Some(&commit) {
            return Ok(Some(Ready {
                is_there: there.is_some(),
                private,
                commit,
                branch,
                base,
            }));
        }
    }
    Err(AppError::msg(format!(
        "GitHub already has {NAMES_MAX} branches named {name}"
    ))
    .into())
}

pub fn push(ready: &Ready) -> AppResult<()> {
    if ready.is_there {
        return Ok(());
    }
    // An empty lease means "only if there is no such branch", so a branch somebody made since is refused, not moved.
    let lease = format!("--force-with-lease=refs/heads/{}:", ready.branch);
    let what = format!("{}:refs/heads/{}", ready.commit, ready.branch);
    let args = [
        "push",
        "-q",
        "--no-verify",
        "--no-follow-tags",
        "--recurse-submodules=no",
        &lease,
        GITHUB,
        &what,
    ];
    ready.private.online(&args, b"").map(drop)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_branch_is_named_in_plain_letters() {
        for (text, name) in [
            (
                "ENG-12: Fix the Login (again)!",
                "eng-12-fix-the-login-again",
            ),
            ("Über–Größe", "uber-grosse"),
            ("../../main", "main"),
            ("--mirror @{1} HEAD.lock", "mirror-1-head-lock"),
            ("登录", "work"),
        ] {
            assert_eq!(slug(text), name);
        }
        assert!(slug(&"word ".repeat(40)).len() <= SLUG_MAX_CHARS);
        assert_eq!(slug(&"x".repeat(90)).len(), SLUG_MAX_CHARS);
    }
}
