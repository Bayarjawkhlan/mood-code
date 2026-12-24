use std::path::{Path, PathBuf};

use serde::Serialize;

use crate::formatter::builtin::{is_executable, system_dirs};
use crate::plugins::download::{Archive, Release};

// npm publishes a sha512 per tarball; these sha256 values were taken from the same files after checking that sha512.
// Bump version, url, size and sha256 together. TypeScript 7 has no tsserver, so the server stays on TypeScript 6.
pub const SERVER_RELEASE: Release = Release {
    name: "typescript-language-server",
    version: "6.1.0",
    dir: "typescript-language-server",
    binary: "lib/cli.mjs",
    url: "https://registry.npmjs.org/typescript-language-server/-/typescript-language-server-6.1.0.tgz",
    sha256: "7e32f3958f4ce9f6e5d7169dd091602456896d2768a62a32b5abc62ea51767b0",
    size: 523_059,
    archive: Archive::NpmPackage,
};

pub static SERVER: Release = SERVER_RELEASE;

pub static TYPESCRIPT: Release = Release {
    name: "TypeScript",
    version: "6.0.3",
    dir: "typescript",
    binary: "lib/tsserver.js",
    url: "https://registry.npmjs.org/typescript/-/typescript-6.0.3.tgz",
    sha256: "33cd0ee1beaa8c9e9d15a9da836c62ddea4c34a42d7c2d349dbc80d94165d22a",
    size: 4_515_854,
    archive: Archive::NpmPackage,
};

#[derive(Serialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "camelCase")]
pub enum TypescriptSource {
    Project,
    Bundled,
}

#[derive(Debug, PartialEq, Eq)]
pub struct ProjectTypescript {
    pub tsserver: PathBuf,
    pub version: String,
}

// The nearest `node_modules/typescript` from the file up to the project root, so a package in a monorepo uses its own.
pub fn project_typescript(root: &Path, file: &Path) -> Option<ProjectTypescript> {
    let start = file
        .parent()
        .filter(|dir| dir.starts_with(root))
        .unwrap_or(root);
    start
        .ancestors()
        .take_while(|dir| dir.starts_with(root))
        .find_map(|dir| {
            let package = dir.join("node_modules/typescript");
            let tsserver = package.join("lib/tsserver.js");
            tsserver.is_file().then(|| ProjectTypescript {
                version: package_version(&package).unwrap_or_else(|| "unknown".into()),
                tsserver,
            })
        })
}

pub fn lacks_packages(root: &Path, file: &Path, main_folder: &Path) -> bool {
    let has_packages = |root: &Path, file: &Path| {
        file.ancestors()
            .skip(1)
            .take_while(|dir| dir.starts_with(root))
            .any(|dir| dir.join("node_modules").is_dir())
    };
    file.strip_prefix(root).is_ok_and(|relative| {
        !has_packages(root, file) && has_packages(main_folder, &main_folder.join(relative))
    })
}

fn package_version(package: &Path) -> Option<String> {
    let text = std::fs::read_to_string(package.join("package.json")).ok()?;
    let json: serde_json::Value = serde_json::from_str(&text).ok()?;
    json.get("version")?.as_str().map(str::to_string)
}

fn parse_version(name: &str) -> Option<(u32, u32, u32)> {
    let mut parts = name.trim_start_matches('v').split('.');
    let mut next = || parts.next()?.parse::<u32>().ok();
    Some((next()?, next()?, next()?))
}

// Version folders newest first; folders that are not a version are left out.
fn versions_in(dir: &Path) -> Vec<PathBuf> {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut found: Vec<((u32, u32, u32), PathBuf)> = entries
        .filter_map(Result::ok)
        .filter_map(|entry| {
            let version = parse_version(&entry.file_name().to_string_lossy())?;
            Some((version, entry.path()))
        })
        .collect();
    found.sort_by_key(|(version, _)| std::cmp::Reverse(*version));
    found.into_iter().map(|(_, path)| path).collect()
}

// PATH and Homebrew first, then the version managers, whose folders a GUI app's PATH never has.
pub fn node_candidates(dirs: &[PathBuf], home: Option<&Path>) -> Vec<PathBuf> {
    let mut candidates: Vec<PathBuf> = dirs.iter().map(|dir| dir.join("node")).collect();
    let Some(home) = home else {
        return candidates;
    };
    candidates.extend(
        versions_in(&home.join(".nvm/versions/node"))
            .into_iter()
            .map(|dir| dir.join("bin/node")),
    );
    for fnm in [
        home.join(".local/share/fnm"),
        home.join("Library/Application Support/fnm"),
        home.join(".fnm"),
    ] {
        candidates.push(fnm.join("aliases/default/bin/node"));
        candidates.extend(
            versions_in(&fnm.join("node-versions"))
                .into_iter()
                .map(|dir| dir.join("installation/bin/node")),
        );
    }
    candidates.push(home.join(".volta/bin/node"));
    candidates
}

pub fn find_node() -> Option<PathBuf> {
    let home = std::env::var_os("HOME").map(PathBuf::from);
    node_candidates(&system_dirs(), home.as_deref())
        .into_iter()
        .find(|candidate| is_executable(candidate))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn touch(path: &Path) {
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, "").unwrap();
    }

    fn executable(path: &Path) {
        touch(path);
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o755)).unwrap();
        }
    }

    fn typescript_at(dir: &Path, version: &str) {
        touch(&dir.join("node_modules/typescript/lib/tsserver.js"));
        std::fs::write(
            dir.join("node_modules/typescript/package.json"),
            format!(r#"{{"name":"typescript","version":"{version}"}}"#),
        )
        .unwrap();
    }

    #[test]
    fn the_nearest_typescript_to_the_file_wins() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path();
        typescript_at(root, "5.9.3");
        typescript_at(&root.join("apps/web"), "6.0.2");
        let found = project_typescript(root, &root.join("apps/web/src/main.ts")).unwrap();
        assert_eq!(found.version, "6.0.2");
        assert_eq!(
            found.tsserver,
            root.join("apps/web/node_modules/typescript/lib/tsserver.js")
        );
        let found = project_typescript(root, &root.join("apps/api/src/main.ts")).unwrap();
        assert_eq!(found.version, "5.9.3");
    }

    #[test]
    fn typescript_above_the_project_is_not_used() {
        let temp = tempfile::tempdir().unwrap();
        typescript_at(temp.path(), "5.0.0");
        let root = temp.path().join("project");
        std::fs::create_dir_all(root.join("src")).unwrap();
        assert_eq!(project_typescript(&root, &root.join("src/a.ts")), None);
    }

    #[test]
    fn a_typescript_without_tsserver_is_skipped() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path();
        touch(&root.join("node_modules/typescript/package.json"));
        assert_eq!(project_typescript(root, &root.join("a.ts")), None);
    }

    #[test]
    fn a_file_outside_the_project_looks_from_the_root() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().join("project");
        typescript_at(&root, "6.0.3");
        let found = project_typescript(&root, Path::new("/elsewhere/lib.d.ts")).unwrap();
        assert_eq!(found.version, "6.0.3");
    }

    #[test]
    fn node_is_looked_up_on_the_path_then_nvm_fnm_and_volta() {
        let temp = tempfile::tempdir().unwrap();
        let home = temp.path().join("home");
        let path_dir = temp.path().join("bin");
        let candidates = node_candidates(std::slice::from_ref(&path_dir), Some(&home));
        assert_eq!(candidates.first(), Some(&path_dir.join("node")));
        assert_eq!(candidates.last(), Some(&home.join(".volta/bin/node")));

        executable(&home.join(".nvm/versions/node/v18.20.0/bin/node"));
        executable(&home.join(".nvm/versions/node/v22.11.0/bin/node"));
        executable(&home.join(".nvm/versions/node/v9.1.0/bin/node"));
        touch(&home.join(".nvm/versions/node/system/bin/node"));
        let candidates = node_candidates(std::slice::from_ref(&path_dir), Some(&home));
        let found = candidates.iter().find(|path| is_executable(path)).unwrap();
        assert_eq!(found, &home.join(".nvm/versions/node/v22.11.0/bin/node"));

        executable(&path_dir.join("node"));
        let candidates = node_candidates(std::slice::from_ref(&path_dir), Some(&home));
        let found = candidates.iter().find(|path| is_executable(path)).unwrap();
        assert_eq!(found, &path_dir.join("node"));
    }

    #[test]
    fn fnm_prefers_its_default_alias_then_the_newest_version() {
        let temp = tempfile::tempdir().unwrap();
        let home = temp.path();
        let fnm = home.join(".local/share/fnm");
        executable(&fnm.join("node-versions/v20.1.0/installation/bin/node"));
        executable(&fnm.join("node-versions/v24.0.0/installation/bin/node"));
        let pick = || {
            node_candidates(&[], Some(home))
                .into_iter()
                .find(|path| is_executable(path))
                .unwrap()
        };
        assert_eq!(
            pick(),
            fnm.join("node-versions/v24.0.0/installation/bin/node")
        );
        executable(&fnm.join("aliases/default/bin/node"));
        assert_eq!(pick(), fnm.join("aliases/default/bin/node"));
    }

    #[test]
    fn the_pinned_releases_come_from_npm_with_a_checksum() {
        for release in [&SERVER, &TYPESCRIPT] {
            assert_eq!(release.sha256.len(), 64, "{}", release.name);
            assert!(release.sha256.chars().all(|c| c.is_ascii_hexdigit()));
            assert!(
                release.url.starts_with("https://registry.npmjs.org/"),
                "{}",
                release.url
            );
            assert!(release.url.ends_with(&format!("-{}.tgz", release.version)));
            assert!(matches!(release.archive, Archive::NpmPackage));
        }
    }

    #[test]
    fn a_worktree_lacks_packages_only_when_its_project_has_them() {
        let temp = tempfile::tempdir().unwrap();
        let (main, worktree) = (temp.path().join("main"), temp.path().join("worktree"));
        let file = worktree.join("apps/web/src/a.ts");
        assert!(!lacks_packages(&worktree, &file, &main));
        std::fs::create_dir_all(main.join("apps/web/node_modules")).unwrap();
        assert!(lacks_packages(&worktree, &file, &main));
        assert!(!lacks_packages(
            &worktree,
            &worktree.join("docs/a.ts"),
            &main
        ));
        std::fs::create_dir_all(worktree.join("node_modules")).unwrap();
        assert!(!lacks_packages(&worktree, &file, &main));
    }
}
