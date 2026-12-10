use std::path::Path;
use std::sync::OnceLock;

use serde::Deserialize;

use super::download::{self, DownloadProgress, Expected};
use crate::error::{AppError, AppResult, blocking};

#[derive(Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct LockFile {
    pub path: String,
    pub url: String,
    pub integrity: String,
    pub size: u64,
}

#[derive(Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Lock {
    pub package: String,
    pub version: String,
    pub files: Vec<LockFile>,
}

impl Lock {
    pub fn size(&self) -> u64 {
        self.files.iter().map(|file| file.size).sum()
    }
}

fn source(name: &str) -> Option<&'static str> {
    Some(match name {
        "pyright" => include_str!("npm/pyright.json"),
        "intelephense" => include_str!("npm/intelephense.json"),
        "bash-language-server" => include_str!("npm/bash-language-server.json"),
        "vscode-langservers-extracted" => include_str!("npm/vscode-langservers-extracted.json"),
        "yaml-language-server" => include_str!("npm/yaml-language-server.json"),
        "sql-formatter" => include_str!("npm/sql-formatter.json"),
        "dockerfile-language-server-nodejs" => {
            include_str!("npm/dockerfile-language-server-nodejs.json")
        }
        _ => return None,
    })
}

const LOCKS: &[&str] = &[
    "pyright",
    "intelephense",
    "bash-language-server",
    "vscode-langservers-extracted",
    "yaml-language-server",
    "sql-formatter",
    "dockerfile-language-server-nodejs",
];

static PARSED: OnceLock<Vec<(&'static str, Lock)>> = OnceLock::new();

pub fn lock(name: &str) -> Option<&'static Lock> {
    PARSED
        .get_or_init(|| {
            LOCKS
                .iter()
                .filter_map(|name| {
                    let lock = serde_json::from_str(source(name)?).ok()?;
                    Some((*name, lock))
                })
                .collect()
        })
        .iter()
        .find(|(id, _)| *id == name)
        .map(|(_, lock)| lock)
}

// Lock paths are `node_modules/<name>` chains; anything else could place files outside the tool's folder.
fn valid_path(path: &str) -> bool {
    path.starts_with("node_modules/")
        && Path::new(path)
            .components()
            .all(|part| matches!(part, std::path::Component::Normal(_)))
}

pub async fn install(
    dir: &Path,
    lock: &'static Lock,
    name: &str,
    mut on_progress: impl FnMut(DownloadProgress),
) -> AppResult<()> {
    tokio::fs::create_dir_all(dir).await?;
    let staging = {
        let dir = dir.to_path_buf();
        blocking(move || download::staging_dir(&dir)).await?
    };
    let result = fetch_all(&staging, lock, name, &mut on_progress).await;
    let result = match result {
        Ok(()) => {
            let (dir, staging, version) =
                (dir.to_path_buf(), staging.clone(), lock.version.clone());
            blocking(move || download::move_into_place(&dir, &version, &staging)).await
        }
        Err(error) => Err(error),
    };
    if result.is_err() {
        let _ = tokio::fs::remove_dir_all(&staging).await;
    }
    result
}

async fn fetch_all(
    staging: &Path,
    lock: &Lock,
    name: &str,
    on_progress: &mut impl FnMut(DownloadProgress),
) -> AppResult<()> {
    let total = lock.size();
    let mut offset = 0;
    for file in &lock.files {
        if !valid_path(&file.path) || !download::is_official(&file.url) {
            return Err(AppError::msg(format!(
                "The pinned {} package list has an unexpected entry: {}",
                lock.package, file.path
            )));
        }
        let archive = staging.join(format!(".part-{}", uuid::Uuid::new_v4()));
        let expected = Expected::Integrity {
            sri: &file.integrity,
            size: file.size,
        };
        let fetched = download::fetch_checked(
            name,
            &file.url,
            expected,
            &archive,
            offset,
            total,
            on_progress,
        )
        .await;
        if fetched.is_ok() {
            let (archive, target) = (archive.clone(), staging.join(&file.path));
            blocking(move || {
                std::fs::create_dir_all(&target)?;
                download::unpack_npm(&archive, &target)
            })
            .await?;
        }
        let _ = tokio::fs::remove_file(&archive).await;
        fetched?;
        offset += file.size;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_lock_parses_and_names_only_npm_tarballs() {
        for name in LOCKS {
            let lock = lock(name).unwrap_or_else(|| panic!("{name} does not parse"));
            assert!(!lock.files.is_empty());
            assert!(
                lock.files
                    .iter()
                    .any(|file| file.path == format!("node_modules/{}", lock.package))
            );
            for file in &lock.files {
                assert!(valid_path(&file.path), "{}", file.path);
                assert!(file.url.starts_with("https://registry.npmjs.org/"));
                assert!(file.integrity.starts_with("sha512-"));
                assert!(file.size > 0);
            }
        }
    }

    #[test]
    fn lock_paths_cannot_leave_the_tool_folder() {
        assert!(valid_path("node_modules/a/node_modules/@scope/b"));
        assert!(!valid_path("node_modules/../../etc"));
        assert!(!valid_path("/node_modules/a"));
        assert!(!valid_path("lib/a"));
    }
}
