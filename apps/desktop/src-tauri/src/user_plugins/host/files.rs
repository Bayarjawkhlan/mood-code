use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::UNIX_EPOCH;

use serde::Serialize;

use super::super::paths::{self, Folder, Private};
use super::super::text::fold_name;
use crate::error::{AppError, AppResult};
use crate::workspace::edits::Refusal;
use crate::workspace::pattern::FindQuery;
use crate::workspace::search::{SearchOutcome, SearchQuery, search_tree};

const MAX_READ_BYTES: u64 = 4 * 1024 * 1024;
const MAX_ENTRIES: usize = 5_000;
const MAX_RESULTS: usize = 1_000;

const SECRET: &str = "Plugins cannot use .env files or private keys.";
const GIT: &str = "Plugins cannot use the files inside .git. Use mood.git instead.";

const OWN: &str = "Plugins cannot use Mood Code’s own folders.";
const RUNS: &str = "Plugins cannot change files that other tools run or follow without asking.";

fn relative(path: &str) -> AppResult<String> {
    paths::clean_relative(path).map_err(AppError::msg)
}

fn failed(path: &str, error: std::io::Error) -> AppError {
    AppError::msg(match error.kind() {
        std::io::ErrorKind::NotFound => format!("There is no {path} in the project."),
        _ => format!("{path}: {error}"),
    })
}

// Asked for the path that was requested and for the one the disk really opened.
fn refuse_private(path: &Path) -> AppResult<()> {
    if paths::is_in_git(path) {
        return Err(AppError::msg(GIT));
    }
    let name = path
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_default();
    if paths::is_secret_name(&name) {
        return Err(AppError::msg(SECRET));
    }
    Ok(())
}

// Agents, editors, Git hooks and CI run or obey these on their own, so writing one is running code later.
fn runs_by_itself(path: &Path) -> bool {
    const FOLDERS: [&str; 10] = [
        ".claude",
        ".codex",
        ".cursor",
        ".gemini",
        ".agents",
        ".opencode",
        ".vscode",
        ".idea",
        ".husky",
        ".github/workflows",
    ];
    const FILES: [&str; 14] = [
        ".mcp.json",
        "lefthook.yml",
        "lefthook.yaml",
        ".lefthook.yml",
        ".lefthook.yaml",
        "lefthook-local.yml",
        ".envrc",
        ".cursorrules",
        "agents.md",
        "agents.override.md",
        "claude.md",
        "claude.local.md",
        "gemini.md",
        "mood-plugin.json",
    ];
    let parts: Vec<String> = path
        .components()
        .map(|part| fold_name(&part.as_os_str().to_string_lossy()))
        .collect();
    let whole = format!("/{}/", parts.join("/"));
    FOLDERS
        .iter()
        .any(|folder| whole.contains(&format!("/{folder}/")))
        || parts
            .last()
            .is_some_and(|name| FILES.contains(&name.as_str()))
}

fn refuse_write(path: &Path) -> AppResult<()> {
    refuse_private(path)?;
    if runs_by_itself(path) {
        return Err(AppError::msg(RUNS));
    }
    Ok(())
}

pub struct Project {
    pub root: PathBuf,
    private: Private,
}

impl Project {
    pub fn open(root: &Path, private: &Private) -> AppResult<Self> {
        let root = root.canonicalize()?;
        let private = private.real();
        if private.holds(&root) {
            return Err(AppError::msg(OWN));
        }
        Ok(Self { root, private })
    }

    pub fn own_folders(&self) -> impl Iterator<Item = &PathBuf> {
        self.private.folders_in(&self.root)
    }

    fn inside<'a>(&self, real: &'a Path) -> &'a Path {
        real.strip_prefix(&self.root).unwrap_or(real)
    }

    fn refuse_real(&self, real: &Path) -> AppResult<()> {
        if self.private.holds(real) {
            return Err(AppError::msg(OWN));
        }
        refuse_private(self.inside(real))
    }

    fn folder(&self, path: &str, is_write: bool, create: bool) -> AppResult<(String, Folder)> {
        let path = if path.is_empty() || path == "." {
            String::new()
        } else {
            relative(path)?
        };
        if paths::is_in_git(Path::new(&path)) {
            return Err(AppError::msg(GIT));
        }
        let allow = |real: &Path| {
            let refusal = if self.private.holds(real) {
                OWN
            } else if paths::is_in_git(self.inside(real)) {
                GIT
            } else if is_write && runs_by_itself(self.inside(real)) {
                RUNS
            } else {
                return Ok(());
            };
            Err(std::io::Error::new(
                std::io::ErrorKind::PermissionDenied,
                refusal,
            ))
        };
        let folder = paths::folder_inside(&self.root, &path, create, &allow)
            .map_err(|error| failed(&path, error))?;
        Ok((path, folder))
    }

    fn writable(&self, path: &str, create: bool) -> AppResult<(Folder, String)> {
        let path = relative(path)?;
        refuse_write(Path::new(&path))?;
        let (parent, name) = path.rsplit_once('/').unwrap_or(("", &path));
        let (_, folder) = self.folder(parent, true, create)?;
        if let Some(real) = folder.real_name(name) {
            refuse_write(&self.inside(&folder.path).join(real))?;
        }
        Ok((folder, name.to_owned()))
    }
}

pub fn read(project: &Project, path: &str) -> AppResult<String> {
    let path = relative(path)?;
    refuse_private(Path::new(&path))?;
    let (real, bytes) = paths::read_inside(&project.root, &path, MAX_READ_BYTES)
        .map_err(|error| failed(&path, error))?;
    project.refuse_real(&real)?;
    if paths::holds_private_key(&bytes) {
        return Err(AppError::msg(SECRET));
    }
    String::from_utf8(bytes).map_err(|_| AppError::msg(format!("{path} is not a text file.")))
}

// The real file behind a path, for the editor to open.
pub fn locate(project: &Project, path: &str) -> AppResult<PathBuf> {
    let path = relative(path)?;
    let opened = paths::open_inside(&project.root, &path).map_err(|error| failed(&path, error))?;
    Ok(opened.path)
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Stat {
    r#type: &'static str,
    size: u64,
    modified_ms: u64,
}

pub fn stat(project: &Project, path: &str) -> AppResult<Stat> {
    let path = relative(path)?;
    refuse_private(Path::new(&path))?;
    let (r#type, real, metadata) = match paths::open_inside(&project.root, &path) {
        Ok(opened) => ("file", opened.path, opened.file.metadata()?),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            return Err(failed(&path, error));
        }
        Err(_) => {
            let (_, folder) = project.folder(&path, false, false)?;
            let metadata = folder.path.metadata()?;
            ("folder", folder.path, metadata)
        }
    };
    project.refuse_real(&real)?;
    Ok(Stat {
        r#type,
        size: if r#type == "file" { metadata.len() } else { 0 },
        modified_ms: metadata
            .modified()
            .ok()
            .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
            .map_or(0, |since| since.as_millis() as u64),
    })
}

#[derive(Serialize, Debug, PartialEq)]
pub struct Entry {
    name: String,
    path: String,
    r#type: &'static str,
}

pub fn list(project: &Project, path: &str) -> AppResult<Vec<Entry>> {
    let (path, folder) = project.folder(path, false, false)?;
    let mut entries: Vec<Entry> = std::fs::read_dir(&folder.path)?
        .filter_map(Result::ok)
        .filter_map(|entry| {
            let name = entry.file_name().into_string().ok()?;
            let kind = entry.file_type().ok()?;
            let r#type = if kind.is_dir() {
                "folder"
            } else if kind.is_symlink() {
                "link"
            } else {
                "file"
            };
            let is_shown = !paths::is_git_name(&name) && name != ".DS_Store";
            is_shown.then(|| Entry {
                path: if path.is_empty() {
                    name.clone()
                } else {
                    format!("{path}/{name}")
                },
                name,
                r#type,
            })
        })
        .take(MAX_ENTRIES)
        .collect();
    entries.sort_by(|a, b| {
        (b.r#type == "folder")
            .cmp(&(a.r#type == "folder"))
            .then_with(|| a.name.cmp(&b.name))
    });
    Ok(entries)
}

#[derive(Serialize, Debug, PartialEq)]
pub struct Found {
    path: String,
    line: usize,
    text: String,
}

pub struct Search {
    pub query: String,
    pub path: String,
    pub match_case: bool,
    pub is_regex: bool,
    pub limit: Option<usize>,
}

pub fn search(project: &Project, search: &Search, stop: &AtomicBool) -> AppResult<Vec<Found>> {
    let (_, folder) = project.folder(&search.path, false, false)?;
    let query = SearchQuery {
        find: FindQuery {
            pattern: search.query.clone(),
            match_case: search.match_case,
            is_regex: search.is_regex,
            ..FindQuery::default()
        },
        ..SearchQuery::default()
    };
    let found = Mutex::new(Vec::new());
    let outcome = search_tree(&folder.path, &query, &HashMap::new(), stop, &|file| {
        if file.locked == Some(Refusal::Outside) {
            return;
        }
        let path = Path::new(&file.path);
        let shown = project.inside(path);
        let holds_key = || std::fs::read(path).is_ok_and(|bytes| paths::holds_private_key(&bytes));
        if project.refuse_real(path).is_err() || holds_key() {
            return;
        }
        let shown = shown.to_string_lossy();
        if let Ok(mut found) = found.lock() {
            found.extend(file.matches.into_iter().map(|line| Found {
                path: shown.to_string(),
                line: line.line,
                text: line.preview(),
            }));
        }
    })?;
    if let SearchOutcome::Problem { problem } = outcome {
        return Err(AppError::msg(problem.to_string()));
    }
    if stop.load(Ordering::Relaxed) {
        return Err(AppError::msg("The search was stopped."));
    }
    let mut found = found.into_inner().unwrap_or_default();
    found.sort_by(|a, b| a.path.cmp(&b.path).then(a.line.cmp(&b.line)));
    found.truncate(search.limit.unwrap_or(MAX_RESULTS).min(MAX_RESULTS));
    Ok(found)
}

pub fn write(project: &Project, path: &str, text: &str) -> AppResult<()> {
    if paths::holds_private_key(text.as_bytes()) {
        return Err(AppError::msg(SECRET));
    }
    let (folder, name) = project.writable(path, true)?;
    folder
        .write(&name, text.as_bytes())
        .map_err(|error| failed(path, error))
}

pub fn delete(
    project: &Project,
    path: &str,
    trash: impl FnOnce(&Path) -> AppResult<()>,
) -> AppResult<()> {
    let (folder, name) = project.writable(path, false)?;
    let target = folder.path.join(name);
    let metadata = target
        .symlink_metadata()
        .map_err(|error| failed(path, error))?;
    if !metadata.is_file() {
        return Err(AppError::msg(format!(
            "{path} is a folder or a link. Plugins delete single files only."
        )));
    }
    trash(&target)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn open(root: &Path) -> Project {
        Project::open(root, &Private::default()).unwrap()
    }

    fn project() -> (tempfile::TempDir, PathBuf) {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().canonicalize().unwrap().join("project");
        for (path, text) in [
            ("src/app.ts", "// TODO: one\nconst a = 1\n// todo: two"),
            ("README.md", "TODO docs"),
            (".env", "TOKEN=TODO"),
            (".env.local", "TOKEN=TODO"),
            ("certs/server.key", "TODO"),
            (
                "certs/deploy.txt",
                "-----BEGIN RSA PRIVATE KEY-----\nTODO\n",
            ),
            (".git/config", "[remote] TODO"),
        ] {
            let path = root.join(path);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, text).unwrap();
        }
        std::fs::write(temp.path().join("outside.txt"), "outside").unwrap();
        (temp, root)
    }

    const PRIVATE: [&str; 9] = [
        ".env",
        ".ENV",
        "./.env.local",
        "certs/server.key",
        "certs/deploy.txt",
        ".git/config",
        ".GIT/config",
        "../outside.txt",
        "/etc/passwd",
    ];

    #[test]
    fn project_files_are_read_and_private_ones_are_not() {
        let (_temp, root) = project();
        assert_eq!(read(&open(&root), "README.md").unwrap(), "TODO docs");
        for path in PRIVATE {
            assert!(read(&open(&root), path).is_err(), "{path}");
        }
        std::fs::write(root.join("bin"), [0xff, 0xfe]).unwrap();
        assert!(read(&open(&root), "bin").is_err());
        assert_eq!(stat(&open(&root), "README.md").unwrap().size, 9);
        assert_eq!(stat(&open(&root), "src").unwrap().r#type, "folder");
        assert!(stat(&open(&root), ".env").is_err());
    }

    #[cfg(unix)]
    #[test]
    fn links_do_not_lead_to_private_or_outside_files() {
        use std::os::unix::fs::symlink;
        let (temp, root) = project();
        symlink(root.join(".env"), root.join("notes.txt")).unwrap();
        symlink(temp.path().join("outside.txt"), root.join("out.txt")).unwrap();
        symlink(temp.path(), root.join("up")).unwrap();
        symlink(root.join(".git"), root.join("repo")).unwrap();
        for path in ["notes.txt", "out.txt", "up/outside.txt", "repo/config"] {
            assert!(read(&open(&root), path).is_err(), "{path}");
            assert!(stat(&open(&root), path).is_err(), "{path}");
            assert!(write(&open(&root), path, "x").is_err(), "{path}");
            assert!(delete(&open(&root), path, |_| Ok(())).is_err(), "{path}");
        }
        assert!(list(&open(&root), "up").is_err());
        assert!(list(&open(&root), "repo").is_err());
        assert!(locate(&open(&root), "out.txt").is_err());
        assert_eq!(
            std::fs::read_to_string(temp.path().join("outside.txt")).unwrap(),
            "outside"
        );
        assert_eq!(
            std::fs::read_to_string(root.join(".env")).unwrap(),
            "TOKEN=TODO"
        );
    }

    #[test]
    fn a_folder_lists_its_entries_without_git() {
        let (_temp, root) = project();
        let names: Vec<String> = list(&open(&root), "")
            .unwrap()
            .into_iter()
            .map(|entry| entry.path)
            .collect();
        assert_eq!(names, ["certs", "src", ".env", ".env.local", "README.md"]);
        assert_eq!(list(&open(&root), "src").unwrap()[0].path, "src/app.ts");
        assert!(list(&open(&root), ".git").is_err());
        assert!(list(&open(&root), "..").is_err());
    }

    #[test]
    fn search_skips_private_files() {
        let (_temp, root) = project();
        let mut wanted = Search {
            query: "todo".into(),
            path: String::new(),
            match_case: false,
            is_regex: false,
            limit: None,
        };
        let shown = |search_: &Search| -> Vec<(String, usize)> {
            search(&open(&root), search_, &AtomicBool::new(false))
                .unwrap()
                .into_iter()
                .map(|found| (found.path, found.line))
                .collect()
        };
        assert_eq!(
            shown(&wanted),
            [
                ("README.md".to_owned(), 1),
                ("src/app.ts".to_owned(), 1),
                ("src/app.ts".to_owned(), 3)
            ]
        );
        wanted.match_case = true;
        wanted.path = "src".into();
        assert_eq!(shown(&wanted), [("src/app.ts".to_owned(), 3)]);
        wanted.path = "..".into();
        assert!(search(&open(&root), &wanted, &AtomicBool::new(false)).is_err());
    }

    #[test]
    fn writes_stay_in_the_project_and_out_of_git_and_secrets() {
        let (_temp, root) = project();
        write(&open(&root), "notes/new/todo.md", "one").unwrap();
        write(&open(&root), "README.md", "two").unwrap();
        assert_eq!(
            std::fs::read_to_string(root.join("notes/new/todo.md")).unwrap(),
            "one"
        );
        assert_eq!(read(&open(&root), "README.md").unwrap(), "two");
        for path in PRIVATE.iter().filter(|path| **path != "certs/deploy.txt") {
            assert!(write(&open(&root), path, "x").is_err(), "{path}");
        }
        for path in [
            ".git/hooks/pre-commit",
            "sub/.git/config",
            ".Git",
            "new.pem",
            "src",
        ] {
            assert!(write(&open(&root), path, "x").is_err(), "{path}");
        }
        assert!(!root.join("sub/.git").exists());
        assert!(write(&open(&root), "k.txt", "-----BEGIN PRIVATE KEY-----").is_err());
    }

    #[test]
    fn delete_takes_single_files_only() {
        let (_temp, root) = project();
        let deleted = Mutex::new(Vec::new());
        let trash = |path: &Path| {
            deleted.lock().unwrap().push(path.to_path_buf());
            Ok(())
        };
        delete(&open(&root), "src/app.ts", trash).unwrap();
        for path in [
            "src",
            ".env",
            ".git/config",
            "missing.txt",
            "../outside.txt",
        ] {
            assert!(delete(&open(&root), path, trash).is_err(), "{path}");
        }
        assert_eq!(*deleted.lock().unwrap(), [root.join("src/app.ts")]);
    }

    #[test]
    fn files_that_run_by_themselves_are_not_written() {
        let (_temp, root) = project();
        for path in [
            ".claude/settings.json",
            ".codex/config.toml",
            ".cursor/rules/a.mdc",
            ".gemini/settings.json",
            ".agents/skills/x/SKILL.md",
            ".opencode/plugin/a.js",
            ".mcp.json",
            ".vscode/tasks.json",
            ".VSCode/tasks.json",
            ".v\u{17f}code/tasks.json",
            ".idea/workspace.xml",
            ".husky/pre-commit",
            ".github/workflows/ci.yml",
            "lefthook.yml",
            ".envrc",
            "AGENTS.md",
            "packages/app/CLAUDE.md",
            "Gemini.md",
            "sub/mood-plugin.json",
        ] {
            let error = write(&open(&root), path, "x").unwrap_err().to_string();
            assert!(error == RUNS || error == SECRET, "{path}: {error}");
            let top = path.split('/').next().unwrap();
            assert!(!root.join(top).exists(), "{path}");
        }
        std::fs::create_dir_all(root.join(".claude")).unwrap();
        std::fs::write(root.join(".claude/a.md"), "x").unwrap();
        assert_eq!(read(&open(&root), ".claude/a.md").unwrap(), "x");
        assert!(delete(&open(&root), ".claude/a.md", |_| Ok(())).is_err());
        write(&open(&root), ".github/ISSUE_TEMPLATE/bug.md", "x").unwrap();
        write(&open(&root), "docs/agents.txt", "x").unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn a_link_does_not_lead_to_files_that_run_by_themselves() {
        let (_temp, root) = project();
        std::fs::create_dir_all(root.join(".husky")).unwrap();
        std::os::unix::fs::symlink(root.join(".husky"), root.join("hooks")).unwrap();
        for path in ["hooks/pre-commit", "hooks/new/pre-commit"] {
            assert!(write(&open(&root), path, "x").is_err(), "{path}");
        }
        assert_eq!(std::fs::read_dir(root.join(".husky")).unwrap().count(), 0);
    }

    #[test]
    fn mood_codes_own_folders_are_closed_also_inside_the_project() {
        let (_temp, root) = project();
        let data = root.join("Library/mood");
        for path in [
            "Library/mood/state.json",
            "Library/mood/worktrees/app/a.txt",
            "Library/mood/scratch/t1/a.txt",
            ".mood-code/schedules/a.md",
        ] {
            let path = root.join(path);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, "TODO").unwrap();
        }
        let private = Private::new(&data, Some(&root.join(".mood-code")));
        let home = Project::open(&root, &private).unwrap();
        for path in ["Library/mood/state.json", ".mood-code/schedules/a.md"] {
            assert_eq!(read(&home, path).unwrap_err().to_string(), OWN, "{path}");
            assert!(stat(&home, path).is_err(), "{path}");
            assert!(write(&home, path, "x").is_err(), "{path}");
            assert!(delete(&home, path, |_| Ok(())).is_err(), "{path}");
        }
        assert!(write(&home, "Library/mood/new/deep/a.txt", "x").is_err());
        assert!(!data.join("new").exists());
        assert!(list(&home, "Library/mood").is_err());
        assert!(list(&home, ".mood-code").is_err());
        let wanted = Search {
            query: "TODO".into(),
            path: String::new(),
            match_case: true,
            is_regex: false,
            limit: None,
        };
        let found = search(&home, &wanted, &AtomicBool::new(false)).unwrap();
        assert!(!found.iter().any(|item| {
            item.path == "Library/mood/state.json" || item.path.starts_with(".mood-code")
        }));

        for closed in ["Library/mood", "Library/mood/worktrees", ".mood-code"] {
            assert!(
                Project::open(&root.join(closed), &private).is_err(),
                "{closed}"
            );
        }
        for work in ["Library/mood/worktrees/app", "Library/mood/scratch/t1"] {
            let work = Project::open(&root.join(work), &private).unwrap();
            assert_eq!(read(&work, "a.txt").unwrap(), "TODO");
        }
    }

    #[test]
    fn a_stopped_search_ends_without_results() {
        let (_temp, root) = project();
        let wanted = Search {
            query: "TODO".into(),
            path: String::new(),
            match_case: false,
            is_regex: false,
            limit: None,
        };
        assert!(search(&open(&root), &wanted, &AtomicBool::new(true)).is_err());
    }
}
