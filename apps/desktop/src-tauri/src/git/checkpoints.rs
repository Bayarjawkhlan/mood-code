use std::path::{Path, PathBuf};
use std::process::{Command, Output, Stdio};

use tauri::State;

use crate::error::{AppError, AppResult, blocking};
use crate::git::source_control::GitProbe;

const REF_ROOT: &str = "refs/mood-code/checkpoints";
const GITLINK_MODE: &str = "160000";

#[tauri::command]
pub async fn checkpoint_create(
    root: String,
    thread_id: String,
    turn_id: String,
    probe: State<'_, GitProbe>,
) -> AppResult<Option<String>> {
    if !probe.is_ready().await {
        return Ok(None);
    }
    blocking(move || create(Path::new(&root), &thread_id, &turn_id)).await
}

#[tauri::command]
pub async fn checkpoint_restore(
    root: String,
    thread_id: String,
    turn_id: String,
    probe: State<'_, GitProbe>,
) -> AppResult<()> {
    probe.require().await?;
    blocking(move || restore(Path::new(&root), &thread_id, &turn_id)).await
}

#[tauri::command]
pub async fn checkpoints_prune(
    root: String,
    thread_id: String,
    probe: State<'_, GitProbe>,
) -> AppResult<()> {
    if !probe.is_ready().await {
        return Ok(());
    }
    blocking(move || prune(Path::new(&root), &thread_id)).await
}

struct Repo {
    toplevel: PathBuf,
    git_dir: PathBuf,
    // Pathspec for the project folder relative to the top level, so a project inside a larger repo
    // never snapshots or restores files outside itself.
    scope: String,
}

impl Repo {
    fn open(root: &Path) -> AppResult<Option<Self>> {
        let output = Command::new("git")
            .args([
                "rev-parse",
                "--path-format=absolute",
                "--show-toplevel",
                "--git-dir",
                "--show-prefix",
            ])
            .current_dir(root)
            .env_remove("GIT_DIR")
            .env_remove("GIT_WORK_TREE")
            .output()
            .map_err(|error| AppError::msg(format!("git is not available: {error}")))?;
        if !output.status.success() {
            return Ok(None);
        }
        let text = String::from_utf8_lossy(&output.stdout);
        let mut lines = text.lines();
        let (Some(toplevel), Some(git_dir)) = (lines.next(), lines.next()) else {
            return Ok(None);
        };
        let prefix = lines.next().unwrap_or("").trim_end_matches('/');
        Ok(Some(Self {
            toplevel: PathBuf::from(toplevel),
            git_dir: PathBuf::from(git_dir),
            scope: if prefix.is_empty() {
                ".".into()
            } else {
                prefix.into()
            },
        }))
    }

    fn project_dir(&self) -> PathBuf {
        if self.scope == "." {
            self.toplevel.clone()
        } else {
            self.toplevel.join(&self.scope)
        }
    }

    fn git(&self, index: Option<&Path>) -> Command {
        let mut command = Command::new("git");
        command
            .current_dir(&self.toplevel)
            .env_remove("GIT_DIR")
            .env_remove("GIT_WORK_TREE")
            .env("GIT_LITERAL_PATHSPECS", "1")
            .stdin(Stdio::null());
        if let Some(index) = index {
            command.env("GIT_INDEX_FILE", index);
        }
        command
    }

    fn run(&self, index: Option<&Path>, args: &[&str]) -> AppResult<String> {
        let output = self.git(index).args(args).output()?;
        checked(args, output)
    }

    fn run_with_input(
        &self,
        index: Option<&Path>,
        args: &[&str],
        input: &[u8],
    ) -> AppResult<String> {
        use std::io::Write;
        let mut child = self
            .git(index)
            .args(args)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()?;
        if let Some(mut stdin) = child.stdin.take() {
            stdin.write_all(input)?;
        }
        checked(args, child.wait_with_output()?)
    }

    fn head(&self) -> Option<String> {
        self.run(None, &["rev-parse", "-q", "--verify", "HEAD^{commit}"])
            .ok()
            .map(|id| id.trim().to_string())
            .filter(|id| !id.is_empty())
    }

    // Starts from a copy of the user's index so `git add` can skip unchanged files by their stat data;
    // the copy is the only index git writes to. Falls back to an empty index if the copy is unusable.
    fn snapshot_tree(&self) -> AppResult<String> {
        let dir = tempfile::tempdir()?;
        let index = dir.path().join("index");
        let real_index = self.git_dir.join("index");
        if real_index.is_file() && std::fs::copy(&real_index, &index).is_ok() {
            if let Ok(tree) = self.write_tree(&index) {
                return Ok(tree);
            }
            std::fs::remove_file(&index)?;
        }
        self.write_tree(&index)
    }

    fn write_tree(&self, index: &Path) -> AppResult<String> {
        self.run(Some(index), &["add", "-A", "--", &self.scope])?;
        Ok(self.run(Some(index), &["write-tree"])?.trim().to_string())
    }
}

fn checked(args: &[&str], output: Output) -> AppResult<String> {
    if output.status.success() {
        return Ok(String::from_utf8_lossy(&output.stdout).into_owned());
    }
    let stderr = String::from_utf8_lossy(&output.stderr);
    Err(AppError::msg(format!(
        "git {} failed: {}",
        args.first().copied().unwrap_or_default(),
        stderr.trim()
    )))
}

fn checkpoint_ref(thread_id: &str, turn_id: &str) -> AppResult<String> {
    Ok(format!(
        "{REF_ROOT}/{}/{}",
        ref_component(thread_id)?,
        ref_component(turn_id)?
    ))
}

fn ref_component(value: &str) -> AppResult<&str> {
    let valid = !value.is_empty()
        && !value.starts_with('.')
        && !value.ends_with(".lock")
        && !value.contains("..")
        && value
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'));
    if valid {
        Ok(value)
    } else {
        Err(AppError::msg(format!("Invalid checkpoint id: {value}")))
    }
}

fn create(root: &Path, thread_id: &str, turn_id: &str) -> AppResult<Option<String>> {
    let reference = checkpoint_ref(thread_id, turn_id)?;
    let Some(repo) = Repo::open(root)? else {
        return Ok(None);
    };
    let tree = repo.snapshot_tree()?;
    let mut args = vec![
        "commit-tree",
        "--no-gpg-sign",
        tree.as_str(),
        "-m",
        "mood-code checkpoint",
    ];
    let head = repo.head();
    if let Some(head) = head.as_deref() {
        args.extend(["-p", head]);
    }
    // commit-tree needs an identity; a fixed one keeps it from failing in repos with no user.email.
    let output = repo
        .git(None)
        .args(&args)
        .env("GIT_AUTHOR_NAME", "Mood Code")
        .env("GIT_AUTHOR_EMAIL", "mood-code@localhost")
        .env("GIT_COMMITTER_NAME", "Mood Code")
        .env("GIT_COMMITTER_EMAIL", "mood-code@localhost")
        .output()?;
    let commit = checked(&args, output)?.trim().to_string();
    repo.run(None, &["update-ref", &reference, &commit])?;
    Ok(Some(commit))
}

fn restore(root: &Path, thread_id: &str, turn_id: &str) -> AppResult<()> {
    let reference = checkpoint_ref(thread_id, turn_id)?;
    let repo =
        Repo::open(root)?.ok_or_else(|| AppError::msg("This folder is not a git repository"))?;
    let target = repo
        .run(
            None,
            &[
                "rev-parse",
                "-q",
                "--verify",
                &format!("{reference}^{{tree}}"),
            ],
        )
        .map_err(|_| AppError::msg("This checkpoint no longer exists"))?
        .trim()
        .to_string();
    let current = repo.snapshot_tree()?;
    let diff = repo.run(
        None,
        &[
            "diff-tree",
            "-r",
            "-z",
            "--no-renames",
            &current,
            &target,
            "--",
            &repo.scope,
        ],
    )?;
    let changes = parse_raw_diff(&diff);

    let project = repo.project_dir();
    for change in changes.iter().filter(|change| change.removes_file()) {
        let path = repo.toplevel.join(&change.path);
        match std::fs::remove_file(&path) {
            Ok(()) => remove_empty_parents(&path, &project),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            Err(error) => return Err(error.into()),
        }
    }

    let restored: Vec<&str> = changes
        .iter()
        .filter(|change| change.writes_file())
        .map(|change| change.path.as_str())
        .collect();
    if restored.is_empty() {
        return Ok(());
    }
    let dir = tempfile::tempdir()?;
    let index = dir.path().join("index");
    repo.run(Some(&index), &["read-tree", &target])?;
    let mut input = Vec::new();
    for path in restored {
        input.extend_from_slice(path.as_bytes());
        input.push(0);
    }
    repo.run_with_input(
        Some(&index),
        &["checkout-index", "-f", "-z", "--stdin"],
        &input,
    )?;
    Ok(())
}

fn prune(root: &Path, thread_id: &str) -> AppResult<()> {
    let thread = ref_component(thread_id)?;
    let Some(repo) = Repo::open(root)? else {
        return Ok(());
    };
    let refs = repo.run(
        None,
        &[
            "for-each-ref",
            "--format=%(refname)",
            &format!("{REF_ROOT}/{thread}/"),
        ],
    )?;
    let commands: String = refs
        .lines()
        .filter(|line| !line.is_empty())
        .map(|reference| format!("delete {reference}\n"))
        .collect();
    if commands.is_empty() {
        return Ok(());
    }
    repo.run_with_input(None, &["update-ref", "--stdin"], commands.as_bytes())?;
    Ok(())
}

#[derive(Debug, PartialEq)]
struct Change {
    old_mode: String,
    new_mode: String,
    path: String,
}

impl Change {
    fn removes_file(&self) -> bool {
        is_file_mode(&self.old_mode) && !is_file_mode(&self.new_mode)
    }

    fn writes_file(&self) -> bool {
        is_file_mode(&self.new_mode)
    }
}

// Gitlinks (nested repos) and absent entries are never touched; only blobs and symlinks are.
fn is_file_mode(mode: &str) -> bool {
    mode != GITLINK_MODE && mode.chars().any(|c| c != '0')
}

// `diff-tree -r -z` raw format: ":<old mode> <new mode> <old id> <new id> <status>\0<path>\0".
fn parse_raw_diff(output: &str) -> Vec<Change> {
    let mut fields = output.split('\0');
    let mut changes = Vec::new();
    while let Some(meta) = fields.next() {
        let Some(meta) = meta.strip_prefix(':') else {
            continue;
        };
        let Some(path) = fields.next() else {
            break;
        };
        let mut parts = meta.split(' ');
        if let (Some(old_mode), Some(new_mode)) = (parts.next(), parts.next()) {
            changes.push(Change {
                old_mode: old_mode.to_string(),
                new_mode: new_mode.to_string(),
                path: path.to_string(),
            });
        }
    }
    changes
}

// Stops at the project folder: a restore that empties it must not remove the folder the project lives in.
fn remove_empty_parents(path: &Path, project: &Path) {
    let mut dir = path.parent();
    while let Some(current) = dir {
        if current == project
            || !current.starts_with(project)
            || std::fs::remove_dir(current).is_err()
        {
            break;
        }
        dir = current.parent();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn git(dir: &Path, args: &[&str]) -> String {
        let output = Command::new("git")
            .args(args)
            .current_dir(dir)
            .env("GIT_AUTHOR_NAME", "Test")
            .env("GIT_AUTHOR_EMAIL", "test@example.com")
            .env("GIT_COMMITTER_NAME", "Test")
            .env("GIT_COMMITTER_EMAIL", "test@example.com")
            .output()
            .unwrap();
        assert!(
            output.status.success(),
            "git {args:?}: {}",
            String::from_utf8_lossy(&output.stderr)
        );
        String::from_utf8_lossy(&output.stdout).into_owned()
    }

    fn repo(object_format: &str) -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        git(
            dir.path(),
            &["init", "-q", &format!("--object-format={object_format}")],
        );
        fs::write(dir.path().join(".gitignore"), "ignored.log\nbuild/\n").unwrap();
        fs::write(dir.path().join("kept.txt"), "kept v1\n").unwrap();
        fs::write(dir.path().join("edited.txt"), "edited v1\n").unwrap();
        fs::write(dir.path().join("removed.txt"), "removed v1\n").unwrap();
        git(dir.path(), &["add", "-A"]);
        git(dir.path(), &["commit", "-q", "-m", "init"]);
        dir
    }

    fn index_state(dir: &Path) -> (String, String, Vec<u8>) {
        (
            git(dir, &["diff", "--cached"]),
            git(dir, &["ls-files", "-s"]),
            fs::read(dir.join(".git/index")).unwrap(),
        )
    }

    fn read(dir: &Path, name: &str) -> Option<String> {
        fs::read_to_string(dir.join(name)).ok()
    }

    fn round_trip(object_format: &str) {
        let dir = repo(object_format);
        let root = dir.path();
        fs::write(root.join("edited.txt"), "edited staged\n").unwrap();
        git(root, &["add", "edited.txt"]);
        fs::write(root.join("untracked.txt"), "untracked v1\n").unwrap();
        fs::write(root.join("ignored.log"), "log v1\n").unwrap();
        let head_before = git(root, &["rev-parse", "HEAD"]);
        let index_before = index_state(root);

        let commit = create(root, "s1", "t1").unwrap().unwrap();
        let expected_len = if object_format == "sha256" { 64 } else { 40 };
        assert_eq!(commit.len(), expected_len);
        assert_eq!(index_state(root), index_before);

        fs::write(root.join("edited.txt"), "edited by agent\n").unwrap();
        fs::remove_file(root.join("removed.txt")).unwrap();
        fs::remove_file(root.join("untracked.txt")).unwrap();
        fs::write(root.join("added.txt"), "added by agent\n").unwrap();
        fs::create_dir_all(root.join("new/deep")).unwrap();
        fs::write(root.join("new/deep/file.txt"), "nested\n").unwrap();
        fs::write(root.join("ignored.log"), "log v2\n").unwrap();
        fs::create_dir_all(root.join("build")).unwrap();
        fs::write(root.join("build/out.bin"), "artifact\n").unwrap();

        restore(root, "s1", "t1").unwrap();

        assert_eq!(read(root, "kept.txt").as_deref(), Some("kept v1\n"));
        assert_eq!(read(root, "edited.txt").as_deref(), Some("edited staged\n"));
        assert_eq!(read(root, "removed.txt").as_deref(), Some("removed v1\n"));
        assert_eq!(
            read(root, "untracked.txt").as_deref(),
            Some("untracked v1\n")
        );
        assert_eq!(read(root, "added.txt"), None);
        assert!(!root.join("new").exists());
        assert_eq!(read(root, "ignored.log").as_deref(), Some("log v2\n"));
        assert_eq!(read(root, "build/out.bin").as_deref(), Some("artifact\n"));
        assert_eq!(git(root, &["rev-parse", "HEAD"]), head_before);
        assert_eq!(index_state(root), index_before);
        assert_eq!(git(root, &["stash", "list"]), "");
        assert_eq!(
            git(root, &["branch", "--format=%(refname)"])
                .lines()
                .count(),
            1
        );
    }

    #[test]
    fn restores_files_in_sha1_repo() {
        round_trip("sha1");
    }

    #[test]
    fn restores_files_in_sha256_repo() {
        round_trip("sha256");
    }

    #[test]
    fn checkpoint_parent_is_head_and_ref_is_written() {
        let dir = repo("sha1");
        let root = dir.path();
        let commit = create(root, "s1", "t1").unwrap().unwrap();
        assert_eq!(
            git(root, &["rev-parse", &format!("{commit}^")]),
            git(root, &["rev-parse", "HEAD"])
        );
        assert_eq!(
            git(root, &["rev-parse", "refs/mood-code/checkpoints/s1/t1"]).trim(),
            commit
        );
    }

    #[test]
    fn works_before_the_first_commit() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        git(root, &["init", "-q"]);
        fs::write(root.join("a.txt"), "one\n").unwrap();
        create(root, "s1", "t1").unwrap().unwrap();
        fs::write(root.join("a.txt"), "two\n").unwrap();
        fs::write(root.join("b.txt"), "new\n").unwrap();
        restore(root, "s1", "t1").unwrap();
        assert_eq!(read(root, "a.txt").as_deref(), Some("one\n"));
        assert_eq!(read(root, "b.txt"), None);
        assert!(!root.join(".git/index").exists());
    }

    #[test]
    fn project_inside_a_larger_repo_stays_in_its_folder() {
        let dir = repo("sha1");
        let top = dir.path();
        fs::create_dir_all(top.join("app")).unwrap();
        fs::write(top.join("app/main.txt"), "main v1\n").unwrap();
        let project = top.join("app");
        create(&project, "s1", "t1").unwrap().unwrap();
        fs::write(top.join("app/main.txt"), "main v2\n").unwrap();
        fs::write(top.join("app/extra.txt"), "extra\n").unwrap();
        fs::write(top.join("kept.txt"), "kept outside\n").unwrap();
        fs::write(top.join("outside.txt"), "outside\n").unwrap();
        restore(&project, "s1", "t1").unwrap();
        assert_eq!(read(top, "app/main.txt").as_deref(), Some("main v1\n"));
        assert_eq!(read(top, "app/extra.txt"), None);
        assert_eq!(read(top, "kept.txt").as_deref(), Some("kept outside\n"));
        assert_eq!(read(top, "outside.txt").as_deref(), Some("outside\n"));
    }

    #[test]
    fn restoring_an_emptied_project_keeps_its_folder() {
        let dir = repo("sha1");
        let top = dir.path();
        let project = top.join("apps/web");
        fs::create_dir_all(&project).unwrap();
        create(&project, "s1", "t1").unwrap().unwrap();
        fs::create_dir_all(project.join("src")).unwrap();
        fs::write(project.join("src/main.txt"), "new\n").unwrap();
        restore(&project, "s1", "t1").unwrap();
        assert_eq!(read(top, "apps/web/src/main.txt"), None);
        assert!(!project.join("src").exists());
        assert!(project.is_dir());
    }

    #[test]
    fn not_a_repo_returns_none() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(create(dir.path(), "s1", "t1").unwrap(), None);
        assert!(restore(dir.path(), "s1", "t1").is_err());
        prune(dir.path(), "s1").unwrap();
    }

    #[test]
    fn prune_deletes_only_that_thread() {
        let dir = repo("sha256");
        let root = dir.path();
        create(root, "s1", "t1").unwrap();
        create(root, "s1", "t2").unwrap();
        create(root, "s2", "t1").unwrap();
        prune(root, "s1").unwrap();
        let refs = git(
            root,
            &["for-each-ref", "--format=%(refname)", "refs/mood-code/"],
        );
        assert_eq!(refs.trim(), "refs/mood-code/checkpoints/s2/t1");
        assert!(restore(root, "s1", "t1").is_err());
    }

    #[test]
    fn rejects_ids_that_are_not_ref_safe() {
        for id in ["", "..", "a/b", "a..b", ".hidden", "x.lock", "a b", "a:b"] {
            assert!(ref_component(id).is_err(), "{id}");
        }
        assert!(ref_component("0b5c-uuid_v4.1").is_ok());
    }

    #[test]
    fn parses_raw_diff_records() {
        let raw = ":100644 000000 aa bb D\0gone.txt\0:000000 100755 aa bb A\0new file.sh\0:160000 000000 aa bb D\0sub\0";
        let changes = parse_raw_diff(raw);
        assert_eq!(changes.len(), 3);
        assert!(changes[0].removes_file() && !changes[0].writes_file());
        assert!(changes[1].writes_file() && changes[1].path == "new file.sh");
        assert!(!changes[2].removes_file() && !changes[2].writes_file());
    }
}
