use std::path::Path;

use serde::{Deserialize, Serialize};
use tauri::State;

use super::lines::blob_bytes;
use super::{check_paths, run, run_on_paths};
use crate::error::{AppError, AppResult, blocking};
use crate::git::source_control::GitProbe;
use crate::workspace::fs::save_target;
use crate::workspace::text::{Expected, LocalPlace, WriteOutcome, version_of, write_with};

// What was at a path. The bytes of a file are kept as a loose blob, which Git itself clears away after two weeks.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Content {
    Missing,
    File { blob: String, is_executable: bool },
    Link { target: String },
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Discarded {
    path: String,
    before: Content,
    // The version discarding left on disk; none where it left no file.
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
    match std::fs::read(path) {
        Ok(bytes) => Ok(Some(version_of(&bytes))),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error.into()),
    }
}

#[cfg(unix)]
fn is_executable(path: &Path) -> bool {
    use std::os::unix::fs::PermissionsExt;
    std::fs::metadata(path).is_ok_and(|meta| meta.permissions().mode() & 0o111 != 0)
}

#[cfg(not(unix))]
fn is_executable(_path: &Path) -> bool {
    false
}

#[cfg(unix)]
fn make_executable(path: &Path) -> std::io::Result<()> {
    use std::os::unix::fs::PermissionsExt;
    let mode = std::fs::metadata(path)?.permissions().mode();
    std::fs::set_permissions(path, std::fs::Permissions::from_mode(mode | 0o111))
}

#[cfg(not(unix))]
fn make_executable(_path: &Path) -> std::io::Result<()> {
    Ok(())
}

async fn content_of(root: &str, path: &str) -> AppResult<Option<Content>> {
    let full = Path::new(root).join(path);
    let Ok(meta) = full.symlink_metadata() else {
        return Ok(Some(Content::Missing));
    };
    if let Some(target) = link_target(&full) {
        return Ok(Some(Content::Link { target }));
    }
    if !meta.is_file() {
        return Ok(None);
    }
    let id = run(root, &["hash-object", "-w", "--no-filters", "--", path]).await?;
    Ok(Some(Content::File {
        blob: id.trim().to_owned(),
        is_executable: is_executable(&full),
    }))
}

// Every file is kept before the first one is touched.
pub(super) async fn discard(root: &str, paths: Vec<String>) -> AppResult<Vec<Discarded>> {
    check_paths(&paths)?;
    if paths.is_empty() {
        return Ok(Vec::new());
    }
    let mut args = vec!["ls-files", "--others", "--exclude-standard", "-z", "--"];
    args.extend(paths.iter().map(String::as_str));
    let untracked = run(root, &args).await?;
    let untracked: Vec<&str> = untracked
        .split('\0')
        .filter(|path| !path.is_empty())
        .collect();
    let mut kept = Vec::new();
    for path in &paths {
        if let Some(before) = content_of(root, path).await? {
            kept.push((path.clone(), before));
        }
    }
    for path in &untracked {
        tokio::fs::remove_file(Path::new(root).join(path)).await?;
    }
    let tracked: Vec<String> = paths
        .iter()
        .filter(|path| !untracked.contains(&path.as_str()))
        .cloned()
        .collect();
    if !tracked.is_empty() {
        run_on_paths(root, &["restore", "--worktree"], &tracked).await?;
    }
    kept.into_iter()
        .map(|(path, before)| {
            let after = version_at(&Path::new(root).join(&path))?;
            Ok(Discarded {
                path,
                before,
                after,
            })
        })
        .collect()
}

fn put_back(path: &Path, item: &Discarded, bytes: Option<Vec<u8>>) -> AppResult<bool> {
    if version_at(path)? != item.after {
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
        Content::File { is_executable, .. } => {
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
            if *is_executable {
                make_executable(path)?;
            }
        }
    }
    Ok(true)
}

async fn undo(root: &str, items: Vec<Discarded>) -> AppResult<Vec<String>> {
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
        let path = Path::new(root).join(&item.path);
        let name = item.path.clone();
        if !blocking(move || put_back(&path, &item, bytes)).await? {
            left.push(name);
        }
    }
    Ok(left)
}

// Answers with the files it left alone, because they changed after they were discarded.
#[tauri::command]
pub async fn git_discard_undo(
    root: String,
    items: Vec<Discarded>,
    probe: State<'_, GitProbe>,
) -> AppResult<Vec<String>> {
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
                undo(&repo.root(), done).await.unwrap(),
                Vec::<String>::new()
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
            undo(&repo.root(), done).await.unwrap(),
            names(&["a.txt", "new.txt"])
        );
        assert_eq!(fs::read(repo.path("a.txt")).unwrap(), b"an agent\n");
        assert_eq!(fs::read(repo.path("new.txt")).unwrap(), b"an agent\n");
        assert_eq!(fs::read(repo.path("b.txt")).unwrap(), b"mine\n");
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn brings_back_links_and_the_executable_bit() {
        use std::os::unix::fs::{PermissionsExt, symlink};
        let repo = Repo::new("sha1");
        repo.commit("a.txt", "a\n");
        symlink("a.txt", repo.path("link")).unwrap();
        repo.write("run.sh", "x\n");
        fs::set_permissions(repo.path("run.sh"), fs::Permissions::from_mode(0o755)).unwrap();
        let done = discard(&repo.root(), names(&["link", "run.sh"]))
            .await
            .unwrap();
        assert!(Path::new(&repo.path("link")).symlink_metadata().is_err());
        assert_eq!(fs::read(repo.path("a.txt")).unwrap(), b"a\n");
        undo(&repo.root(), done).await.unwrap();
        assert_eq!(
            fs::read_link(repo.path("link")).unwrap(),
            Path::new("a.txt")
        );
        assert!(is_executable(Path::new(&repo.path("run.sh"))));
    }
}
