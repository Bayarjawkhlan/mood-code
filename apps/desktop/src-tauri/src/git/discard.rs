use std::collections::HashSet;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use tauri::State;

use super::lines::{Entry, LINK, blob_bytes, parse_entries};
use super::{GIT_TIMEOUT, check_paths, failure, git, output, run, run_on_paths};
use crate::error::{AppError, AppResult, blocking};
use crate::git::source_control::GitProbe;
use crate::workspace::fs::save_target;
use crate::workspace::text::{
    Expected, LocalPlace, TextFile, WriteOutcome, version_of, write_with,
};

// What was at a path. The bytes of a file are kept as a loose blob, which Git itself clears away after two weeks.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Content {
    Missing,
    File { blob: String, mode: Option<u32> },
    Link { target: String },
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Discarded {
    path: String,
    before: Content,
    after: Option<String>,
}

fn link_target(path: &Path) -> Option<String> {
    let target = std::fs::read_link(path).ok()?;
    Some(target.to_string_lossy().into_owned())
}

fn version_at(path: &Path) -> AppResult<Option<String>> {
    if let Some(target) = link_target(path) {
        return Ok(Some(format!("link:{target}")));
    }
    match crate::system::guarded::read(path) {
        Ok(bytes) => Ok(Some(version_of(&bytes))),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error.into()),
    }
}

#[cfg(unix)]
fn mode_of(path: &Path) -> Option<u32> {
    use std::os::unix::fs::PermissionsExt;
    Some(std::fs::metadata(path).ok()?.permissions().mode() & 0o7777)
}

#[cfg(not(unix))]
fn mode_of(_path: &Path) -> Option<u32> {
    None
}

#[cfg(unix)]
fn set_mode(path: &Path, mode: u32) -> std::io::Result<()> {
    use std::os::unix::fs::PermissionsExt;
    std::fs::set_permissions(path, std::fs::Permissions::from_mode(mode))
}

#[cfg(not(unix))]
fn set_mode(_path: &Path, _mode: u32) -> std::io::Result<()> {
    Ok(())
}

// A folder or a link that took the place of a file is more than the file Git would put there.
fn check_place(root: &str, path: &str) -> AppResult<()> {
    let mut place = PathBuf::from(root);
    let parts: Vec<_> = Path::new(path).components().collect();
    for (at, part) in parts.iter().enumerate() {
        place.push(part);
        let meta = match place.symlink_metadata() {
            Ok(meta) => meta,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(()),
            Err(error) => return Err(error.into()),
        };
        let is_last = at + 1 == parts.len();
        if is_last && meta.is_dir() {
            return Err(AppError::msg(format!(
                "{path} is a folder now. Move it away first, or what is in it would be lost"
            )));
        }
        if !is_last && !meta.is_dir() {
            let taken: PathBuf = parts[..=at].iter().collect();
            return Err(AppError::msg(format!(
                "{} is no folder any more. Move it away first, or it would be lost",
                taken.display()
            )));
        }
    }
    Ok(())
}

// `problem` is why discarding stopped, when `items` could not all be put back after it.
#[derive(Serialize, Debug, PartialEq, Eq)]
pub struct Outcome {
    items: Vec<Discarded>,
    problem: Option<String>,
}

struct Kept {
    item: Discarded,
    version: Option<String>,
    is_untracked: bool,
}

async fn content_of(root: &str, path: &str) -> AppResult<(Content, Option<String>)> {
    let full = Path::new(root).join(path);
    if full.symlink_metadata().is_err() {
        return Ok((Content::Missing, None));
    }
    if let Some(target) = link_target(&full) {
        let version = format!("link:{target}");
        return Ok((Content::Link { target }, Some(version)));
    }
    let id = run(root, &["hash-object", "-w", "--no-filters", "--", path]).await?;
    let blob = id.trim().to_owned();
    // Read back from Git, so the version is the one of the bytes that were kept.
    let version = version_of(&blob_bytes(root, &blob).await?);
    let mode = mode_of(&full);
    Ok((Content::File { blob, mode }, Some(version)))
}

// What `git restore` is going to write. A later look at the disk could take somebody else's text for it.
async fn restored_version(root: &str, entry: &Entry) -> AppResult<String> {
    if entry.mode == LINK {
        let target = blob_bytes(root, &entry.id).await?;
        return Ok(format!("link:{}", String::from_utf8_lossy(&target)));
    }
    let mut command = git(root);
    command.args(["cat-file", "--filters", &format!(":./{}", entry.name)]);
    let result = output(command, None, GIT_TIMEOUT).await?;
    if !result.status.success() {
        return Err(failure(&result, "git cat-file failed"));
    }
    Ok(version_of(&result.stdout))
}

async fn listed(root: &str, args: &[&str], paths: &[String]) -> AppResult<String> {
    let mut all = args.to_vec();
    all.push("--");
    all.extend(paths.iter().map(String::as_str));
    run(root, &all).await
}

async fn keep(root: &str, paths: Vec<String>) -> AppResult<Vec<Kept>> {
    for path in &paths {
        check_place(root, path)?;
    }
    let untracked = listed(
        root,
        &["ls-files", "--others", "--exclude-standard", "-z"],
        &paths,
    )
    .await?;
    let untracked: HashSet<&str> = untracked.split('\0').collect();
    let entries = parse_entries(&listed(root, &["ls-files", "-s", "-z"], &paths).await?);
    let mut kept = Vec::new();
    for path in paths {
        let is_untracked = untracked.contains(path.as_str());
        let after = if is_untracked {
            None
        } else {
            let entry = entries
                .iter()
                .find(|entry| entry.name == path && entry.stage == "0")
                .ok_or_else(|| AppError::msg(format!("{path} has nothing in Git to go back to")))?;
            Some(restored_version(root, entry).await?)
        };
        let (before, version) = content_of(root, &path).await?;
        kept.push(Kept {
            item: Discarded {
                path,
                before,
                after,
            },
            version,
            is_untracked,
        });
    }
    Ok(kept)
}

fn check_unchanged(root: &str, kept: &Kept) -> AppResult<()> {
    let path = &kept.item.path;
    check_place(root, path)?;
    if version_at(&Path::new(root).join(path))? == kept.version {
        return Ok(());
    }
    Err(AppError::msg(format!(
        "{path} changed at the same moment. Look at it and try again"
    )))
}

// `taken` gets what may be gone from the disk, also when this fails halfway.
async fn take_out<'a>(root: &str, kept: &'a [Kept], taken: &mut Vec<&'a Kept>) -> AppResult<()> {
    let tracked: Vec<String> = kept
        .iter()
        .filter(|kept| !kept.is_untracked)
        .map(|kept| kept.item.path.clone())
        .collect();
    for one in kept {
        check_unchanged(root, one)?;
    }
    if !tracked.is_empty() {
        taken.extend(kept.iter().filter(|kept| !kept.is_untracked));
        run_on_paths(root, &["restore", "--worktree"], &tracked).await?;
    }
    for one in kept.iter().filter(|kept| kept.is_untracked) {
        check_unchanged(root, one)?;
        tokio::fs::remove_file(Path::new(root).join(&one.item.path)).await?;
        taken.push(one);
    }
    Ok(())
}

async fn back_out(root: &str, taken: Vec<&Kept>, error: AppError) -> AppResult<Outcome> {
    let items = taken.iter().map(|kept| kept.item.clone()).collect();
    let undone = undo(root, items).await;
    let lost: Vec<Discarded> = taken
        .into_iter()
        .filter(|kept| {
            let now = version_at(&Path::new(root).join(&kept.item.path));
            !now.is_ok_and(|version| version == kept.version)
        })
        .map(|kept| kept.item.clone())
        .collect();
    if lost.is_empty() {
        return Err(error);
    }
    let problem = match undone {
        Ok(_) => error.to_string(),
        Err(second) => format!("{error}\n{second}"),
    };
    Ok(Outcome {
        items: lost,
        problem: Some(problem),
    })
}

// Every file is kept before the first one is touched, and all of them come back when one cannot be discarded.
pub(super) async fn discard(root: &str, paths: Vec<String>) -> AppResult<Outcome> {
    check_paths(&paths)?;
    if paths.is_empty() {
        return Ok(Outcome {
            items: Vec::new(),
            problem: None,
        });
    }
    let kept = keep(root, paths).await?;
    let mut taken = Vec::new();
    if let Err(error) = take_out(root, &kept, &mut taken).await {
        return back_out(root, taken, error).await;
    }
    Ok(Outcome {
        items: kept.into_iter().map(|kept| kept.item).collect(),
        problem: None,
    })
}

fn put_back(root: &str, item: &Discarded, bytes: Option<Vec<u8>>) -> AppResult<bool> {
    let path = &Path::new(root).join(&item.path);
    let is_free = check_place(root, &item.path).is_ok();
    if !is_free || !version_at(path).is_ok_and(|version| version == item.after) {
        return Ok(false);
    }
    match &item.before {
        Content::Missing => {
            if item.after.is_some() {
                std::fs::remove_file(path)?;
            }
        }
        Content::Link { target } => {
            #[cfg(unix)]
            {
                if item.after.is_some() {
                    std::fs::remove_file(path)?;
                }
                if let Some(parent) = path.parent() {
                    std::fs::create_dir_all(parent)?;
                }
                std::os::unix::fs::symlink(target, path)?;
            }
            #[cfg(not(unix))]
            {
                let _ = target;
                return Ok(false);
            }
        }
        Content::File { mode, .. } => {
            let Some(bytes) = bytes else {
                return Ok(false);
            };
            let is_link = item
                .after
                .as_ref()
                .is_some_and(|version| version.starts_with("link:"));
            let expected = if is_link {
                std::fs::remove_file(path)?;
                Expected::Missing
            } else {
                match &item.after {
                    Some(version) => Expected::Version {
                        version: version.clone(),
                    },
                    None => Expected::Missing,
                }
            };
            let place = LocalPlace::new(save_target(path)?)?;
            if write_with(&place, &expected, |_| bytes)? == WriteOutcome::Changed {
                return Ok(false);
            }
            if let Some(mode) = mode {
                set_mode(path, *mode)?;
            }
        }
    }
    Ok(true)
}

#[derive(Serialize, Debug, PartialEq, Eq)]
pub struct LeftAlone {
    path: String,
    text: Option<String>,
}

async fn undo(root: &str, items: Vec<Discarded>) -> AppResult<Vec<LeftAlone>> {
    let paths: Vec<String> = items.iter().map(|item| item.path.clone()).collect();
    check_paths(&paths)?;
    // Read before the first file is touched, since the blob of one may be gone.
    let mut ready = Vec::new();
    for item in items {
        let bytes =
            match &item.before {
                Content::File { blob, .. } => Some(blob_bytes(root, blob).await.map_err(|_| {
                    AppError::msg("Git has cleared the discarded text away meanwhile")
                })?),
                _ => None,
            };
        ready.push((item, bytes));
    }
    let mut left = Vec::new();
    for (item, bytes) in ready {
        let folder = root.to_owned();
        let path = item.path.clone();
        let text = bytes
            .as_deref()
            .and_then(|bytes| Some(TextFile::from_bytes(bytes).ok()?.text));
        if !blocking(move || put_back(&folder, &item, bytes)).await? {
            left.push(LeftAlone { path, text });
        }
    }
    Ok(left)
}

#[tauri::command]
pub async fn git_discard_undo(
    root: String,
    items: Vec<Discarded>,
    probe: State<'_, GitProbe>,
) -> AppResult<Vec<LeftAlone>> {
    probe.require().await?;
    undo(&root, items).await
}

#[cfg(test)]
mod tests {
    use std::fs;

    use super::*;
    use crate::git::lines::tests::Repo;

    fn names(all: &[&str]) -> Vec<String> {
        all.iter().map(|name| (*name).to_owned()).collect()
    }

    #[tokio::test]
    async fn undoes_a_discard_byte_for_byte() {
        for format in ["sha1", "sha256"] {
            let repo = Repo::new(format);
            repo.commit("a.txt", "a\n");
            repo.commit("gone.txt", "gone\n");
            let edited: &[u8] = b"\xEF\xBB\xBFa\r\nb\nno end \xFF";
            repo.write("a.txt", edited);
            repo.write("n\u{fc}/new file.bin", b"\0\x01");
            fs::remove_file(repo.path("gone.txt")).unwrap();
            let all = names(&["a.txt", "n\u{fc}/new file.bin", "gone.txt"]);
            let done = discard(&repo.root(), all).await.unwrap();
            assert_eq!(fs::read(repo.path("a.txt")).unwrap(), b"a\n");
            assert_eq!(fs::read(repo.path("gone.txt")).unwrap(), b"gone\n");
            assert!(!Path::new(&repo.path("n\u{fc}/new file.bin")).exists());

            assert_eq!(
                undo(&repo.root(), done.items).await.unwrap(),
                Vec::<LeftAlone>::new()
            );
            assert_eq!(fs::read(repo.path("a.txt")).unwrap(), edited);
            assert!(!Path::new(&repo.path("gone.txt")).exists());
            assert_eq!(
                fs::read(repo.path("n\u{fc}/new file.bin")).unwrap(),
                b"\0\x01"
            );
        }
    }

    #[tokio::test]
    async fn leaves_a_file_alone_that_changed_after_the_discard() {
        let repo = Repo::new("sha1");
        repo.commit("a.txt", "a\n");
        repo.commit("b.txt", "b\n");
        repo.write("a.txt", "mine\n");
        repo.write("b.txt", "mine\n");
        repo.write("new.txt", "mine\n");
        let done = discard(&repo.root(), names(&["a.txt", "b.txt", "new.txt"]))
            .await
            .unwrap();
        repo.write("a.txt", "an agent\n");
        repo.write("new.txt", "an agent\n");
        assert_eq!(
            undo(&repo.root(), done.items).await.unwrap(),
            ["a.txt", "new.txt"].map(|path| LeftAlone {
                path: path.into(),
                text: Some("mine\n".into())
            })
        );
        assert_eq!(fs::read(repo.path("a.txt")).unwrap(), b"an agent\n");
        assert_eq!(fs::read(repo.path("new.txt")).unwrap(), b"an agent\n");
        assert_eq!(fs::read(repo.path("b.txt")).unwrap(), b"mine\n");
    }

    #[tokio::test]
    async fn gives_the_text_back_when_the_place_is_taken() {
        let repo = Repo::new("sha1");
        repo.write("a.txt", "mine\n");
        repo.write("dir/b.txt", "mine\n");
        repo.write("c.txt", "mine\n");
        let done = discard(&repo.root(), names(&["a.txt", "dir/b.txt", "c.txt"]))
            .await
            .unwrap();
        repo.write("a.txt/inside", "new\n");
        fs::remove_dir_all(repo.path("dir")).unwrap();
        repo.write("dir", "new\n");
        assert_eq!(
            undo(&repo.root(), done.items).await.unwrap(),
            ["a.txt", "dir/b.txt"].map(|path| LeftAlone {
                path: path.into(),
                text: Some("mine\n".into())
            })
        );
        assert_eq!(fs::read(repo.path("a.txt/inside")).unwrap(), b"new\n");
        assert_eq!(fs::read(repo.path("dir")).unwrap(), b"new\n");
        assert_eq!(fs::read(repo.path("c.txt")).unwrap(), b"mine\n");
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn brings_back_links_and_the_mode_a_file_had() {
        use std::os::unix::fs::{PermissionsExt, symlink};
        let repo = Repo::new("sha1");
        repo.commit("a.txt", "a\n");
        symlink("a.txt", repo.path("link")).unwrap();
        repo.write("run.sh", "x\n");
        repo.write("tool.sh", "x\n");
        let set_mode = |name: &str, mode| {
            fs::set_permissions(repo.path(name), fs::Permissions::from_mode(mode)).unwrap();
        };
        let mode_of =
            |name: &str| fs::metadata(repo.path(name)).unwrap().permissions().mode() & 0o7777;
        set_mode("tool.sh", 0o755);
        repo.git(&["add", "tool.sh"]);
        repo.git(&["commit", "-qm", "tool"]);
        repo.write("tool.sh", "mine\n");
        set_mode("tool.sh", 0o640);
        set_mode("run.sh", 0o750);
        let done = discard(&repo.root(), names(&["link", "run.sh", "tool.sh"]))
            .await
            .unwrap();
        assert!(Path::new(&repo.path("link")).symlink_metadata().is_err());
        assert_eq!(fs::read(repo.path("a.txt")).unwrap(), b"a\n");
        assert_eq!(mode_of("tool.sh") & 0o111, 0o111);
        undo(&repo.root(), done.items).await.unwrap();
        assert_eq!(
            fs::read_link(repo.path("link")).unwrap(),
            Path::new("a.txt")
        );
        assert_eq!([mode_of("run.sh"), mode_of("tool.sh")], [0o750, 0o640]);
    }

    #[tokio::test]
    async fn refuses_a_path_that_became_a_folder() {
        let repo = Repo::new("sha1");
        repo.commit("conf", "conf\n");
        repo.commit(".gitignore", "ignored\n");
        fs::remove_file(repo.path("conf")).unwrap();
        repo.write("conf/mine", "mine\n");
        repo.write("conf/ignored", "ignored\n");
        repo.write("other.txt", "other\n");
        let all = names(&["other.txt", "conf"]);
        let error = discard(&repo.root(), all).await.unwrap_err();
        assert!(error.to_string().contains("conf is a folder now"));
        assert_eq!(fs::read(repo.path("conf/mine")).unwrap(), b"mine\n");
        assert_eq!(fs::read(repo.path("conf/ignored")).unwrap(), b"ignored\n");
        assert_eq!(fs::read(repo.path("other.txt")).unwrap(), b"other\n");
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn refuses_when_the_folder_became_a_file_or_a_link() {
        let repo = Repo::new("sha1");
        repo.commit("dir/a.txt", "a\n");
        repo.write("elsewhere/a.txt", "outside\n");
        fs::remove_dir_all(repo.path("dir")).unwrap();
        repo.write("dir", "precious\n");
        let error = discard(&repo.root(), names(&["dir/a.txt"]))
            .await
            .unwrap_err();
        assert!(error.to_string().contains("dir is no folder any more"));
        assert_eq!(fs::read(repo.path("dir")).unwrap(), b"precious\n");

        fs::remove_file(repo.path("dir")).unwrap();
        std::os::unix::fs::symlink("elsewhere", repo.path("dir")).unwrap();
        assert!(discard(&repo.root(), names(&["dir/a.txt"])).await.is_err());
        assert_eq!(
            fs::read_link(repo.path("dir")).unwrap(),
            Path::new("elsewhere")
        );
        assert_eq!(
            fs::read(repo.path("elsewhere/a.txt")).unwrap(),
            b"outside\n"
        );
    }

    #[tokio::test]
    async fn discards_nothing_when_a_file_changes_in_between() {
        let repo = Repo::new("sha1");
        repo.commit("a.txt", "a\n");
        repo.commit("b.txt", "b\n");
        repo.write("a.txt", "mine\n");
        repo.write("b.txt", "mine\n");
        repo.write("new.txt", "mine\n");
        let kept = keep(&repo.root(), names(&["a.txt", "b.txt", "new.txt"]))
            .await
            .unwrap();
        repo.write("b.txt", "an agent\n");
        let mut taken = Vec::new();
        assert!(take_out(&repo.root(), &kept, &mut taken).await.is_err());
        assert!(taken.is_empty());
        assert_eq!(fs::read(repo.path("a.txt")).unwrap(), b"mine\n");
        assert_eq!(fs::read(repo.path("b.txt")).unwrap(), b"an agent\n");
        assert_eq!(fs::read(repo.path("new.txt")).unwrap(), b"mine\n");
    }

    #[tokio::test]
    async fn says_what_stayed_discarded_when_it_backs_out() {
        let repo = Repo::new("sha1");
        repo.commit("a.txt", "a\n");
        repo.commit("b.txt", "b\n");
        for has_agent in [false, true] {
            repo.write("a.txt", "mine\n");
            repo.write("b.txt", "mine\n");
            repo.write("new.txt", "mine\n");
            let root = repo.root();
            let kept = keep(&root, names(&["a.txt", "b.txt", "new.txt"]))
                .await
                .unwrap();
            let mut taken = Vec::new();
            take_out(&root, &kept, &mut taken).await.unwrap();
            if has_agent {
                repo.write("a.txt", "an agent\n");
            }
            let outcome = back_out(&root, taken, AppError::msg("stopped")).await;
            assert_eq!(fs::read(repo.path("b.txt")).unwrap(), b"mine\n");
            assert_eq!(fs::read(repo.path("new.txt")).unwrap(), b"mine\n");
            if has_agent {
                let expected = Outcome {
                    items: vec![kept[0].item.clone()],
                    problem: Some("stopped".into()),
                };
                assert_eq!(outcome.unwrap(), expected);
            } else {
                assert_eq!(outcome.unwrap_err().to_string(), "stopped");
            }
        }
    }

    #[tokio::test]
    async fn knows_what_it_leaves_before_it_writes() {
        let repo = Repo::new("sha1");
        repo.commit(".gitattributes", "*.txt text eol=crlf\n");
        repo.commit("a.txt", "a\nb\n");
        repo.write("a.txt", "mine\r\n");
        let kept = keep(&repo.root(), names(&["a.txt"])).await.unwrap();
        assert_eq!(kept[0].item.after, Some(version_of(b"a\r\nb\r\n")));
        let done = discard(&repo.root(), names(&["a.txt"])).await.unwrap();
        assert_eq!(fs::read(repo.path("a.txt")).unwrap(), b"a\r\nb\r\n");
        assert_eq!(undo(&repo.root(), done.items).await.unwrap(), []);
        assert_eq!(fs::read(repo.path("a.txt")).unwrap(), b"mine\r\n");
    }
}
