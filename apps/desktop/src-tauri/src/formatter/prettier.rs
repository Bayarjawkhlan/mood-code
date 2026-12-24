use std::path::{Path, PathBuf};
use std::process::Stdio;

use globset::{Glob, GlobBuilder};
use serde_json::{Map, Value};

use crate::error::{AppError, AppResult, blocking};

pub const PRETTIER_EXTENSIONS: [&str; 19] = [
    "js", "jsx", "mjs", "cjs", "ts", "tsx", "mts", "cts", "css", "scss", "less", "html", "htm",
    "json", "jsonc", "md", "markdown", "yaml", "yml",
];
const BIOME_EXTENSIONS: [&str; 11] = [
    "js", "jsx", "mjs", "cjs", "ts", "tsx", "mts", "cts", "json", "jsonc", "css",
];

#[derive(Debug, Clone, PartialEq)]
pub enum ProjectFormatter {
    Prettier(PathBuf),
    Biome(PathBuf),
    Oxfmt(PathBuf),
}

#[derive(Debug, PartialEq)]
pub enum ProjectChoice {
    Use(ProjectFormatter),
    // Another formatter would restyle the whole file, so this one's files stay as they are.
    NotInstalled(&'static str),
    None,
}

impl ProjectFormatter {
    pub fn name(&self) -> &'static str {
        match self {
            Self::Prettier(_) => "Prettier",
            Self::Biome(_) => "Biome",
            Self::Oxfmt(_) => "Oxfmt",
        }
    }

    pub fn program(&self) -> &Path {
        match self {
            Self::Prettier(path) | Self::Biome(path) | Self::Oxfmt(path) => path,
        }
    }

    // Prettier loads its plugins from the folder it runs in. Biome looks for its config from there upwards.
    pub fn folder(&self, root: &Path, path: &Path) -> PathBuf {
        let found = match self {
            Self::Prettier(program) => program.ancestors().nth(3),
            Self::Biome(_) => project_dirs(root, path).find(|dir| biome_config(dir).is_some()),
            Self::Oxfmt(_) => None,
        };
        found.unwrap_or(root).to_path_buf()
    }
}

// Prettier reads only the ignore files of the folder it runs in. Naming one replaces them all, and Prettier 2 takes one.
pub fn ignore_files(folder: &Path, root: &Path) -> Vec<PathBuf> {
    if folder == root || (folder.starts_with(root) && folder.join(".prettierignore").is_file()) {
        return Vec::new();
    }
    let version = std::fs::read_to_string(folder.join("node_modules/prettier/package.json"))
        .ok()
        .and_then(|text| serde_json::from_str::<Value>(&text).ok())
        .and_then(|json| {
            json.get("version")?
                .as_str()?
                .split('.')
                .next()?
                .parse()
                .ok()
        })
        .unwrap_or(2);
    let mut files = vec![root.join(".prettierignore")];
    if version >= 3 {
        files.extend([root.join(".gitignore"), folder.join(".gitignore")]);
    }
    files.retain(|file| file.is_file());
    files
}

// Ancestors of the file's folder that are inside the project, nearest first.
pub fn project_dirs<'a>(root: &'a Path, path: &'a Path) -> impl Iterator<Item = &'a Path> {
    path.parent()
        .into_iter()
        .flat_map(Path::ancestors)
        .take_while(move |dir| !root.as_os_str().is_empty() && dir.starts_with(root))
}

fn biome_formatter_enabled(config: &Path) -> bool {
    let Ok(text) = crate::system::guarded::read_to_string(config) else {
        return true;
    };
    // biome.jsonc may hold comments; when it does not parse, assume the default (formatter on).
    serde_json::from_str::<Value>(&text)
        .ok()
        .and_then(|json| json.pointer("/formatter/enabled").and_then(Value::as_bool))
        .unwrap_or(true)
}

// Exit 1 is the only "untracked" answer. Any other failure (dubious ownership, broken repo, no git) counts as tracked
// when the folder sits in a repository, so a committed `.bin` never runs because git could not be asked.
fn git_tracks(repo_dir: &Path, relative: &Path) -> bool {
    let in_repo = || repo_dir.ancestors().any(|dir| dir.join(".git").exists());
    // Running the macOS stub git would open the Command Line Tools installer on every save.
    if !crate::git::source_control::git_ready_cached() {
        return in_repo();
    }
    let status = std::process::Command::new("git")
        .args(["ls-files", "--error-unmatch", "--"])
        .arg(relative)
        .current_dir(repo_dir)
        .env_remove("GIT_DIR")
        .env_remove("GIT_WORK_TREE")
        .env("GIT_LITERAL_PATHSPECS", "1")
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status();
    match status.ok().and_then(|status| status.code()) {
        Some(0) => true,
        Some(1) => false,
        _ => in_repo(),
    }
}

// Asked from the real folder, because git calls everything behind a symlink untracked.
fn is_tracked(path: &Path) -> bool {
    path.parent()
        .and_then(|folder| folder.canonicalize().ok())
        .zip(path.file_name())
        .is_none_or(|(folder, name)| git_tracks(&folder, Path::new(name)))
}

// A `.bin` entry a package manager wrote, not one committed to the repo: running it on save must not run code that
// came with a clone. npm, yarn and bun link `.bin` entries; pnpm writes shell shims and links the package from `.pnpm`.
fn installed_bin(dir: &Path, bin: &str, package: &str) -> Option<PathBuf> {
    let project = dir.canonicalize().ok()?;
    let node_modules = project.join("node_modules").canonicalize().ok()?;
    let entry = Path::new("node_modules").join(".bin").join(bin);
    let kind = project.join(&entry).symlink_metadata().ok()?.file_type();
    let installed = if kind.is_symlink() {
        project.join(&entry).canonicalize().ok()?
    } else if kind.is_file() {
        let linked = project.join("node_modules").join(package);
        if !linked.symlink_metadata().ok()?.file_type().is_symlink() {
            return None;
        }
        // The package may be in this folder's `.pnpm`, a parent workspace's or the store all projects share.
        let trusted = !is_committed(&project, package) && !is_tracked(&project.join(&entry));
        return trusted.then(|| dir.join(entry));
    } else {
        return None;
    };
    if !installed.starts_with(&node_modules) || !installed.exists() {
        return None;
    }
    let tracked = is_tracked(&project.join(&entry)) || is_tracked(&installed);
    (!tracked).then(|| dir.join(entry))
}

// For a package started by its own file, not through `.bin`: TypeScript's `tsc` runs in Node.js.
pub fn is_committed(dir: &Path, package: &str) -> bool {
    let link = dir.join("node_modules").join(package);
    let Ok(real) = link.canonicalize() else {
        return true;
    };
    is_tracked(&link) || git_tracks(&real, Path::new("."))
}

fn biome_config(dir: &Path) -> Option<PathBuf> {
    ["biome.json", "biome.jsonc"]
        .iter()
        .map(|name| dir.join(name))
        .find(|file| file.is_file())
}

fn uses_oxfmt(dir: &Path) -> bool {
    [
        ".oxfmtrc.json",
        ".oxfmtrc.jsonc",
        "oxfmt.config.ts",
        "oxfmt.config.mts",
    ]
    .iter()
    .any(|name| dir.join(name).is_file())
}

#[derive(Clone, Copy)]
pub struct Place<'a> {
    pub root: &'a Path,
    pub path: &'a Path,
    // Git checks out no packages, so a new worktree uses the ones of the project it belongs to.
    pub main_folder: Option<&'a Path>,
}

fn installed(place: Place<'_>, bin: &str, package: &str) -> Option<PathBuf> {
    let Place {
        root,
        path,
        main_folder,
    } = place;
    project_dirs(root, path)
        .find_map(|dir| installed_bin(dir, bin, package))
        .or_else(|| {
            let main = main_folder?;
            let twin = main.join(path.strip_prefix(root).ok()?);
            project_dirs(main, &twin).find_map(|dir| installed_bin(dir, bin, package))
        })
}

// The nearest folder with a formatter's config decides. An installed Prettier says little: many projects have it only
// as a dependency and are written for another formatter.
pub fn project_formatter(place: Place<'_>, extension: &str) -> ProjectChoice {
    if !PRETTIER_EXTENSIONS.contains(&extension) {
        return ProjectChoice::None;
    }
    let prettier = || {
        installed(place, "prettier", "prettier").map_or(ProjectChoice::None, |found| {
            ProjectChoice::Use(ProjectFormatter::Prettier(found))
        })
    };
    for dir in project_dirs(place.root, place.path) {
        let has_biome = BIOME_EXTENSIONS.contains(&extension)
            && biome_config(dir)
                .as_deref()
                .is_some_and(biome_formatter_enabled);
        if has_biome && let Some(biome) = installed(place, "biome", "@biomejs/biome") {
            return ProjectChoice::Use(ProjectFormatter::Biome(biome));
        }
        let has_oxfmt = uses_oxfmt(dir);
        if has_oxfmt && let Some(oxfmt) = installed(place, "oxfmt", "oxfmt") {
            return ProjectChoice::Use(ProjectFormatter::Oxfmt(oxfmt));
        }
        if matches!(config_in_dir(dir), Ok(Some(_))) {
            return prettier();
        }
        if has_biome || has_oxfmt {
            return ProjectChoice::NotInstalled(if has_biome { "Biome" } else { "Oxfmt" });
        }
    }
    prettier()
}

pub fn project_formatters_at(root: &Path) -> Vec<ProjectFormatter> {
    let mut found = Vec::new();
    if let Some(biome) = installed_bin(root, "biome", "@biomejs/biome")
        && biome_config(root)
            .as_deref()
            .is_some_and(biome_formatter_enabled)
    {
        found.push(ProjectFormatter::Biome(biome));
    }
    let has_oxfmt = uses_oxfmt(root);
    if has_oxfmt && let Some(oxfmt) = installed_bin(root, "oxfmt", "oxfmt") {
        found.push(ProjectFormatter::Oxfmt(oxfmt));
    }
    if !has_oxfmt && let Some(prettier) = installed_bin(root, "prettier", "prettier") {
        found.push(ProjectFormatter::Prettier(prettier));
    }
    found
}

enum ConfigFile {
    Options(Value),
    Unreadable,
}

const PRETTIER_JS_CONFIGS: [&str; 12] = [
    ".prettierrc.js",
    ".prettierrc.ts",
    ".prettierrc.mjs",
    ".prettierrc.mts",
    ".prettierrc.cjs",
    ".prettierrc.cts",
    "prettier.config.js",
    "prettier.config.ts",
    "prettier.config.mjs",
    "prettier.config.mts",
    "prettier.config.cjs",
    "prettier.config.cts",
];

fn parse_json_or_yaml(text: &str) -> Result<Value, String> {
    serde_json::from_str(text)
        .or_else(|_| yaml_serde::from_str(text).map_err(|error| error.to_string()))
}

fn package_prettier_key(value: Value) -> Option<ConfigFile> {
    match value.get("prettier")? {
        Value::Object(_) => value.get("prettier").cloned().map(ConfigFile::Options),
        // A string names a shared config package, which only Node can load.
        _ => Some(ConfigFile::Unreadable),
    }
}

// Mirrors Prettier's search order inside one folder; `None` means keep looking in the parent.
fn config_in_dir(dir: &Path) -> AppResult<Option<ConfigFile>> {
    let read = |name: &str| crate::system::guarded::read_to_string(dir.join(name)).ok();
    let invalid = |name: &str, error: String| {
        AppError::msg(format!(
            "Could not read {}: {error}",
            dir.join(name).display()
        ))
    };

    if let Some(text) = read("package.json") {
        let value: Value = serde_json::from_str(&text)
            .map_err(|error| invalid("package.json", error.to_string()))?;
        if let Some(config) = package_prettier_key(value) {
            return Ok(Some(config));
        }
    }
    if let Some(text) = read("package.yaml") {
        let value: Value = yaml_serde::from_str(&text)
            .map_err(|error| invalid("package.yaml", error.to_string()))?;
        if let Some(config) = package_prettier_key(value) {
            return Ok(Some(config));
        }
    }
    for name in [
        ".prettierrc",
        ".prettierrc.json",
        ".prettierrc.yaml",
        ".prettierrc.yml",
        ".prettierrc.json5",
    ] {
        if let Some(text) = read(name) {
            if text.trim().is_empty() {
                return Ok(Some(ConfigFile::Options(Value::Object(Map::new()))));
            }
            return match parse_json_or_yaml(&text) {
                Ok(value) => Ok(Some(ConfigFile::Options(value))),
                // JSON5 with comments or trailing commas is valid for Prettier but not for these parsers.
                Err(_) if name == ".prettierrc.json5" => Ok(Some(ConfigFile::Unreadable)),
                Err(error) => Err(invalid(name, error)),
            };
        }
    }
    if PRETTIER_JS_CONFIGS
        .iter()
        .any(|name| dir.join(name).is_file())
    {
        return Ok(Some(ConfigFile::Unreadable));
    }
    if let Some(text) = read(".prettierrc.toml") {
        let table: toml::Table = text
            .parse()
            .map_err(|error: toml::de::Error| invalid(".prettierrc.toml", error.to_string()))?;
        let value = serde_json::to_value(table)?;
        return Ok(Some(ConfigFile::Options(value)));
    }
    Ok(None)
}

fn glob_list(value: Option<&Value>) -> Vec<String> {
    match value {
        Some(Value::String(glob)) => vec![glob.clone()],
        Some(Value::Array(globs)) => globs
            .iter()
            .filter_map(Value::as_str)
            .map(str::to_owned)
            .collect(),
        _ => Vec::new(),
    }
}

// Prettier matches globs without a slash against the file name, the rest against the path from the config's folder.
fn matches_any(globs: &[String], relative: &Path) -> bool {
    let name = relative.file_name().map(Path::new).unwrap_or(relative);
    globs.iter().any(|glob| {
        let target = if glob.contains('/') { relative } else { name };
        GlobBuilder::new(glob.trim_start_matches("./"))
            .literal_separator(true)
            .build()
            .or_else(|_| Glob::new(glob))
            .is_ok_and(|glob| glob.compile_matcher().is_match(target))
    })
}

fn options_for(config: Value, relative: &Path) -> Value {
    let Value::Object(mut options) = config else {
        return Value::Object(Map::new());
    };
    let overrides = options.remove("overrides");
    for key in ["$schema", "plugins", "pluginSearchDirs"] {
        options.remove(key);
    }
    for entry in overrides
        .as_ref()
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
    {
        let included = matches_any(&glob_list(entry.get("files")), relative);
        let excluded = matches_any(&glob_list(entry.get("excludeFiles")), relative);
        if included
            && !excluded
            && let Some(Value::Object(patch)) = entry.get("options")
        {
            options.extend(patch.clone());
        }
    }
    Value::Object(options)
}

fn resolve_prettier_config(root: &Path, path: &Path) -> AppResult<Value> {
    for dir in project_dirs(root, path) {
        match config_in_dir(dir)? {
            Some(ConfigFile::Options(config)) => {
                let relative = path.strip_prefix(dir).unwrap_or(path);
                return Ok(options_for(config, relative));
            }
            Some(ConfigFile::Unreadable) => break,
            None => {}
        }
    }
    Ok(Value::Object(Map::new()))
}

#[tauri::command]
pub async fn prettier_config(root: String, path: String) -> AppResult<Value> {
    blocking(move || resolve_prettier_config(Path::new(&root), Path::new(&path))).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::formatter::tests::Project;

    #[cfg(unix)]
    fn found(project: &Project, relative: &str) -> Option<&'static str> {
        let path = project.root().join(relative);
        let extension = crate::formatter::extension(&path);
        let place = Place {
            root: project.root(),
            path: &path,
            main_folder: None,
        };
        match project_formatter(place, &extension) {
            ProjectChoice::Use(found) => Some(found.name()),
            ProjectChoice::NotInstalled(_) => Some("not installed"),
            ProjectChoice::None => None,
        }
    }

    fn options(project: &Project, relative: &str) -> Value {
        resolve_prettier_config(project.root(), &project.root().join(relative)).unwrap()
    }

    #[cfg(unix)]
    #[test]
    fn project_prettier_is_found_in_a_parent_package() {
        let project = Project::new();
        assert_eq!(found(&project, "src/app.tsx"), None);
        project.install("prettier");
        assert_eq!(found(&project, "packages/web/src/app.ts"), Some("Prettier"));
        assert_eq!(found(&project, "main.rs"), None);
    }

    #[cfg(unix)]
    #[test]
    fn committed_bin_entries_are_treated_as_missing() {
        let project = Project::new();
        project.install("prettier");
        project.git(&["init", "-q"]);
        project.git(&["add", "-f", "node_modules/.bin/prettier"]);
        assert_eq!(found(&project, "src/app.ts"), None);
    }

    #[cfg(unix)]
    #[test]
    fn committed_link_targets_are_treated_as_missing() {
        let project = Project::new();
        project.install("prettier");
        project.git(&["init", "-q"]);
        project.git(&["add", "-f", "node_modules/prettier/bin/prettier.js"]);
        assert_eq!(found(&project, "src/app.ts"), None);
    }

    #[cfg(unix)]
    #[test]
    fn untracked_install_in_a_git_repo_is_used() {
        crate::git::source_control::assume_git_ready();
        let project = Project::new();
        project.install("prettier");
        project.git(&["init", "-q"]);
        project.write("src/app.ts", "");
        project.git(&["add", "src/app.ts"]);
        assert_eq!(found(&project, "src/app.ts"), Some("Prettier"));
    }

    #[cfg(unix)]
    #[test]
    fn bin_files_that_are_not_package_manager_links_are_treated_as_missing() {
        let project = Project::new();
        project.write("node_modules/.bin/prettier", "#!/bin/sh\n");
        assert_eq!(found(&project, "src/app.ts"), None);
        let outside = project.write("tools/prettier", "#!/bin/sh\n");
        std::fs::remove_file(project.root().join("node_modules/.bin/prettier")).unwrap();
        project.link("node_modules/.bin/prettier", outside.to_str().unwrap());
        assert_eq!(found(&project, "src/app.ts"), None);
    }

    #[cfg(unix)]
    #[test]
    fn pnpm_shims_count_when_the_package_links_into_the_pnpm_store() {
        let project = Project::new();
        project.write("node_modules/.bin/prettier", "#!/bin/sh\n");
        project.write(
            "node_modules/.pnpm/prettier@3.6.2/node_modules/prettier/bin/prettier.cjs",
            "",
        );
        project.link(
            "node_modules/prettier",
            ".pnpm/prettier@3.6.2/node_modules/prettier",
        );
        assert_eq!(found(&project, "src/app.ts"), Some("Prettier"));
        project.git(&["init", "-q"]);
        project.git(&[
            "add",
            "-f",
            "node_modules/.pnpm/prettier@3.6.2/node_modules/prettier/bin/prettier.cjs",
        ]);
        assert_eq!(found(&project, "src/app.ts"), None);
    }

    #[cfg(unix)]
    #[test]
    fn a_clone_cannot_hide_its_own_formatter_behind_a_link() {
        crate::git::source_control::assume_git_ready();
        let project = Project::new();
        project.write("nm/.bin/prettier", "#!/bin/sh\n");
        project.link("nm/prettier", "/usr");
        project.link("node_modules", "nm");
        project.git(&["init", "-q"]);
        assert_eq!(found(&project, "src/app.ts"), Some("Prettier"));
        project.git(&["add", "-f", "nm", "node_modules"]);
        assert_eq!(found(&project, "src/app.ts"), None);
    }

    #[cfg(unix)]
    #[test]
    fn a_workspace_package_of_the_repository_is_not_an_installed_formatter() {
        crate::git::source_control::assume_git_ready();
        let project = Project::new();
        project.write("package.json", r#"{ "name": "prettier" }"#);
        project.write("app/node_modules/.bin/prettier", "#!/bin/sh\n");
        project.link("app/node_modules/prettier", "../..");
        project.git(&["init", "-q"]);
        project.git(&["add", "package.json"]);
        assert_eq!(found(&project, "app/src/a.ts"), None);
    }

    #[cfg(unix)]
    #[test]
    fn biome_wins_over_prettier_only_with_a_config_and_a_supported_language() {
        let project = Project::new();
        project.install("prettier");
        project.install("biome");
        assert_eq!(found(&project, "src/app.ts"), Some("Prettier"));
        project.write("biome.jsonc", "{ // comment\n}");
        assert_eq!(found(&project, "src/app.ts"), Some("Biome"));
        assert_eq!(found(&project, "README.md"), Some("Prettier"));
        let names: Vec<_> = project_formatters_at(project.root())
            .iter()
            .map(ProjectFormatter::name)
            .collect();
        assert_eq!(names, vec!["Biome", "Prettier"]);
    }

    #[cfg(unix)]
    #[test]
    fn a_prettier_dependency_never_restyles_a_project_written_for_oxfmt() {
        let project = Project::new();
        project.write(".oxfmtrc.json", "{}");
        project.write("apps/web/node_modules/prettier/bin/prettier.js", "");
        project.link(
            "apps/web/node_modules/.bin/prettier",
            "../prettier/bin/prettier.js",
        );
        assert_eq!(found(&project, "apps/web/src/a.ts"), Some("not installed"));
        project.install("oxfmt");
        assert_eq!(found(&project, "apps/web/src/a.ts"), Some("Oxfmt"));
        assert_eq!(found(&project, "README.md"), Some("Oxfmt"));
        let names: Vec<_> = project_formatters_at(project.root())
            .iter()
            .map(ProjectFormatter::name)
            .collect();
        assert_eq!(names, vec!["Oxfmt"]);
    }

    #[cfg(unix)]
    #[test]
    fn the_nearest_formatter_config_decides() {
        let project = Project::new();
        for bin in ["prettier", "oxfmt", "biome"] {
            project.install(bin);
        }
        project.write(".oxfmtrc.jsonc", "{}");
        project.write("packages/a/.prettierrc", "semi: false");
        project.write("packages/b/biome.json", "{}");
        project.write("packages/c/package.json", "{ broken");
        assert_eq!(found(&project, "packages/a/x.ts"), Some("Prettier"));
        assert_eq!(found(&project, "packages/b/x.ts"), Some("Biome"));
        assert_eq!(found(&project, "packages/b/x.md"), Some("Oxfmt"));
        assert_eq!(found(&project, "packages/c/x.ts"), Some("Oxfmt"));
    }

    #[cfg(unix)]
    #[test]
    fn a_missing_biome_leaves_the_file_to_a_prettier_config_beside_it_only() {
        let project = Project::new();
        project.install("prettier");
        project.write("biome.json", "{}");
        assert_eq!(found(&project, "src/app.ts"), Some("not installed"));
        project.write(".prettierrc", "semi: false");
        assert_eq!(found(&project, "src/app.ts"), Some("Prettier"));
    }

    #[cfg(unix)]
    #[test]
    fn biome_with_its_formatter_off_is_not_used() {
        let project = Project::new();
        project.install("biome");
        project.write("biome.json", r#"{ "formatter": { "enabled": false } }"#);
        assert_eq!(found(&project, "src/app.ts"), None);
    }

    #[cfg(unix)]
    #[test]
    fn tools_outside_the_project_root_are_ignored() {
        let project = Project::new();
        project.install("prettier");
        let root = project.root().join("app");
        let path = root.join("src/app.ts");
        for root in [root.as_path(), Path::new("")] {
            let place = Place {
                root,
                path: &path,
                main_folder: None,
            };
            assert_eq!(project_formatter(place, "ts"), ProjectChoice::None);
        }
    }

    #[cfg(unix)]
    #[test]
    fn a_worktree_without_packages_uses_the_formatter_of_its_project() {
        let (main, worktree) = (Project::new(), Project::new());
        main.install("oxfmt");
        main.write("apps/web/node_modules/prettier/bin/prettier.js", "");
        main.link(
            "apps/web/node_modules/.bin/prettier",
            "../prettier/bin/prettier.js",
        );
        worktree.write(".oxfmtrc.json", "{}");
        worktree.write("apps/web/.prettierrc", "semi: false");
        let choice = |relative: &str, main_folder| {
            let path = worktree.root().join(relative);
            let place = Place {
                root: worktree.root(),
                path: &path,
                main_folder,
            };
            project_formatter(place, "ts")
        };
        let of_main = |relative: &str| main.root().join(relative);
        assert_eq!(
            choice("src/a.ts", None),
            ProjectChoice::NotInstalled("Oxfmt")
        );
        assert_eq!(
            choice("src/a.ts", Some(main.root())),
            ProjectChoice::Use(ProjectFormatter::Oxfmt(of_main("node_modules/.bin/oxfmt")))
        );
        assert_eq!(
            choice("apps/web/a.ts", Some(main.root())),
            ProjectChoice::Use(ProjectFormatter::Prettier(of_main(
                "apps/web/node_modules/.bin/prettier"
            )))
        );
    }

    #[cfg(unix)]
    #[test]
    fn prettier_runs_where_its_plugins_are_with_the_ignore_file_of_the_project() {
        let project = Project::new();
        let root = project.root();
        let path = root.join("frontend/src/a.ts");
        let prettier = ProjectFormatter::Prettier(root.join("frontend/node_modules/.bin/prettier"));
        let folder = prettier.folder(root, &path);
        assert_eq!(folder, root.join("frontend"));
        assert_eq!(ignore_files(&folder, root), Vec::<PathBuf>::new());
        let ignored = project.write(".prettierignore", "dist\n");
        let git_ignored = project.write(".gitignore", "out\n");
        assert_eq!(ignore_files(root, root), Vec::<PathBuf>::new());
        assert_eq!(ignore_files(&folder, root), vec![ignored.clone()]);
        project.write(
            "frontend/node_modules/prettier/package.json",
            r#"{ "version": "3.6.2" }"#,
        );
        assert_eq!(ignore_files(&folder, root), vec![ignored, git_ignored]);
        project.write("frontend/.prettierignore", "dist\n");
        assert_eq!(ignore_files(&folder, root), Vec::<PathBuf>::new());
        project.write("frontend/biome.json", "{}");
        let biome = ProjectFormatter::Biome(root.join("node_modules/.bin/biome"));
        assert_eq!(biome.folder(root, &path), root.join("frontend"));
        assert_eq!(biome.folder(root, &root.join("a.ts")), root);
    }

    #[cfg(unix)]
    #[test]
    fn pnpm_shims_count_when_the_package_is_in_a_store_outside_the_folder() {
        crate::git::source_control::assume_git_ready();
        let (store, project) = (Project::new(), Project::new());
        store.write("prettier/bin/prettier.cjs", "");
        project.write("node_modules/.bin/prettier", "#!/bin/sh\n");
        project.link(
            "node_modules/prettier",
            store.root().join("prettier").to_str().unwrap(),
        );
        project.git(&["init", "-q"]);
        assert_eq!(found(&project, "src/app.ts"), Some("Prettier"));
        project.git(&["add", "-f", "node_modules/prettier"]);
        assert_eq!(found(&project, "src/app.ts"), None);
    }

    #[test]
    fn prettierrc_reads_json_and_yaml() {
        let project = Project::new();
        project.write(".prettierrc", r#"{ "semi": false, "$schema": "x" }"#);
        assert_eq!(
            options(&project, "a.ts"),
            serde_json::json!({ "semi": false })
        );
        project.write(".prettierrc", "singleQuote: true\nprintWidth: 120\n");
        assert_eq!(
            options(&project, "a.ts"),
            serde_json::json!({ "singleQuote": true, "printWidth": 120 })
        );
    }

    #[test]
    fn package_json_prettier_key_wins_and_shared_configs_give_defaults() {
        let project = Project::new();
        project.write(".prettierrc", r#"{ "semi": false }"#);
        project.write(
            "package.json",
            r#"{ "name": "a", "prettier": { "tabWidth": 4 } }"#,
        );
        assert_eq!(
            options(&project, "a.ts"),
            serde_json::json!({ "tabWidth": 4 })
        );
        project.write(
            "package.json",
            r#"{ "name": "a", "prettier": "@company/prettier-config" }"#,
        );
        assert_eq!(options(&project, "a.ts"), serde_json::json!({}));
    }

    #[test]
    fn js_configs_give_defaults_and_stop_the_search() {
        let project = Project::new();
        project.write(".prettierrc", r#"{ "semi": false }"#);
        project.write("web/prettier.config.mjs", "export default {}");
        assert_eq!(options(&project, "web/a.ts"), serde_json::json!({}));
    }

    #[test]
    fn nearest_config_and_toml_are_used() {
        let project = Project::new();
        project.write(".prettierrc", r#"{ "semi": false }"#);
        project.write("web/.prettierrc.toml", "tabWidth = 8\n");
        assert_eq!(
            options(&project, "web/src/a.ts"),
            serde_json::json!({ "tabWidth": 8 })
        );
    }

    #[test]
    fn overrides_apply_by_name_and_by_path() {
        let project = Project::new();
        project.write(
            ".prettierrc.json",
            r#"{ "semi": false, "overrides": [
                { "files": "*.md", "options": { "proseWrap": "always" } },
                { "files": ["legacy/**/*.js"], "excludeFiles": "legacy/keep.js", "options": { "semi": true } }
            ] }"#,
        );
        assert_eq!(
            options(&project, "docs/a.md"),
            serde_json::json!({ "semi": false, "proseWrap": "always" })
        );
        assert_eq!(
            options(&project, "legacy/x/a.js"),
            serde_json::json!({ "semi": true })
        );
        assert_eq!(
            options(&project, "legacy/keep.js"),
            serde_json::json!({ "semi": false })
        );
    }

    #[test]
    fn broken_prettierrc_is_an_error() {
        let project = Project::new();
        project.write(".prettierrc", "{ semi: [");
        assert!(resolve_prettier_config(project.root(), &project.root().join("a.ts")).is_err());
    }
}
