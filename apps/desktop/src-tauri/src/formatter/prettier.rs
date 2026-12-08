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
}

impl ProjectFormatter {
    pub fn name(&self) -> &'static str {
        match self {
            Self::Prettier(_) => "Prettier",
            Self::Biome(_) => "Biome",
        }
    }

    pub fn program(&self) -> &Path {
        match self {
            Self::Prettier(path) | Self::Biome(path) => path,
        }
    }
}

// Ancestors of the file's folder that are inside the project, nearest first.
pub fn project_dirs<'a>(root: &'a Path, path: &'a Path) -> impl Iterator<Item = &'a Path> {
    path.parent()
        .into_iter()
        .flat_map(Path::ancestors)
        .take_while(move |dir| !root.as_os_str().is_empty() && dir.starts_with(root))
}

fn biome_formatter_enabled(config: &Path) -> bool {
    let Ok(text) = std::fs::read_to_string(config) else {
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
        let target = linked.canonicalize().ok()?;
        if !target.starts_with(node_modules.join(".pnpm")) {
            return None;
        }
        target
    } else {
        return None;
    };
    if !installed.starts_with(&node_modules) || !installed.exists() {
        return None;
    }
    let tracked = git_tracks(&project, &entry)
        || installed
            .strip_prefix(&project)
            .is_ok_and(|relative| git_tracks(&project, relative));
    (!tracked).then(|| dir.join(entry))
}

fn biome_config(dir: &Path) -> Option<PathBuf> {
    ["biome.json", "biome.jsonc"]
        .iter()
        .map(|name| dir.join(name))
        .find(|file| file.is_file())
}

pub fn project_formatter(root: &Path, path: &Path, extension: &str) -> Option<ProjectFormatter> {
    if !PRETTIER_EXTENSIONS.contains(&extension) {
        return None;
    }
    let mut prettier = None;
    let mut biome = None;
    let mut config = None;
    for dir in project_dirs(root, path) {
        prettier = prettier.or_else(|| installed_bin(dir, "prettier", "prettier"));
        biome = biome.or_else(|| installed_bin(dir, "biome", "@biomejs/biome"));
        config = config.or_else(|| biome_config(dir));
    }
    let uses_biome = BIOME_EXTENSIONS.contains(&extension)
        && biome.is_some()
        && config.as_deref().is_some_and(biome_formatter_enabled);
    if uses_biome {
        return biome.map(ProjectFormatter::Biome);
    }
    prettier.map(ProjectFormatter::Prettier)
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
    if let Some(prettier) = installed_bin(root, "prettier", "prettier") {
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
    let read = |name: &str| std::fs::read_to_string(dir.join(name)).ok();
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
        project_formatter(project.root(), &path, &extension).map(|found| found.name())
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
        assert_eq!(project_formatter(&root, &path, "ts"), None);
        assert_eq!(project_formatter(Path::new(""), &path, "ts"), None);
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
