use std::path::{Path, PathBuf};

use serde::Deserialize;
use serde_json::{Value, json};

use super::library::Library;
use super::manifest::{MANIFEST_FILE, is_kebab};
use crate::error::{AppError, AppResult};

pub const SCHEMA_URL: &str = "https://raw.githubusercontent.com/bayarjawkhlan/mood-code/main/examples/plugins/mood-plugin.schema.json";

#[derive(Deserialize, Clone, Copy, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum Kind {
    Tool,
    Theme,
    IconTheme,
    Formatter,
    LanguageServer,
    Commands,
}

type Files = &'static [(&'static str, &'static str)];

impl Kind {
    fn files(self) -> Files {
        match self {
            Self::Tool => &[
                ("index.html", include_str!("templates/tool/index.html")),
                ("main.js", include_str!("templates/tool/main.js")),
                ("style.css", include_str!("templates/tool/style.css")),
            ],
            Self::Theme => &[(
                "themes/dark.json",
                include_str!("templates/theme/themes/dark.json"),
            )],
            Self::IconTheme => &[
                (
                    "icons/theme.json",
                    include_str!("templates/icon-theme/icons/theme.json"),
                ),
                (
                    "icons/file.svg",
                    include_str!("templates/icon-theme/icons/file.svg"),
                ),
                (
                    "icons/text.svg",
                    include_str!("templates/icon-theme/icons/text.svg"),
                ),
                (
                    "icons/folder.svg",
                    include_str!("templates/icon-theme/icons/folder.svg"),
                ),
                (
                    "icons/folder-open.svg",
                    include_str!("templates/icon-theme/icons/folder-open.svg"),
                ),
            ],
            Self::Formatter => &[("format.mjs", include_str!("templates/formatter/format.mjs"))],
            Self::LanguageServer => &[(
                "server.mjs",
                include_str!("templates/language-server/server.mjs"),
            )],
            Self::Commands => &[(
                "prompts/review.md",
                include_str!("templates/commands/prompts/review.md"),
            )],
        }
    }

    fn about(self) -> &'static str {
        match self {
            Self::Tool => "Lists the TODO comments of the open project.",
            Self::Theme => "A dark colour theme.",
            Self::IconTheme => "Plain outline icons for files and folders.",
            Self::Formatter => "Removes spaces at the end of lines in text files.",
            Self::LanguageServer => "Marks TODO in text files.",
            Self::Commands => "A review prompt with a command and a shortcut.",
        }
    }

    fn permissions(self) -> Value {
        match self {
            Self::Tool => json!(["workspace:read"]),
            _ => json!([]),
        }
    }

    fn contributes(self, name: &str) -> Value {
        match self {
            Self::Tool => json!({
                "tools": [{ "id": "main", "title": name, "icon": "list-todo", "entry": "index.html" }],
                "commands": [{
                    "id": "open",
                    "title": "Open the todo list",
                    "action": { "type": "openTool", "tool": "main" }
                }],
                "statusItems": [{ "id": "count", "text": "todos", "tool": "main" }]
            }),
            Self::Theme => json!({
                "themes": [{ "id": "dark", "title": name, "kind": "dark", "path": "themes/dark.json" }]
            }),
            Self::IconTheme => json!({
                "iconThemes": [{ "id": "icons", "title": name, "path": "icons/theme.json" }]
            }),
            Self::Formatter => json!({
                "formatters": [{
                    "id": "main",
                    "title": name,
                    "fileTypes": [".txt"],
                    "command": ["node", "{plugin}/format.mjs"]
                }]
            }),
            Self::LanguageServer => json!({
                "languageServers": [{
                    "id": "main",
                    "title": name,
                    "fileTypes": [".txt"],
                    "languageId": "plaintext",
                    "command": ["node", "{plugin}/server.mjs"],
                    "install": "Install Node.js from nodejs.org."
                }]
            }),
            Self::Commands => json!({
                "commands": [{
                    "id": "review",
                    "title": "Insert the review prompt",
                    "action": { "type": "insertPrompt", "prompt": "review" }
                }],
                "keybindings": [{ "command": "review", "key": "Mod+Alt+Shift+R" }],
                "prompts": [{ "id": "review", "title": "Review my changes", "path": "prompts/review.md" }]
            }),
        }
    }
}

fn id_from(name: &str) -> String {
    let mut id = String::new();
    for char in name.chars().flat_map(char::to_lowercase) {
        if char.is_ascii_alphanumeric() {
            id.push(char);
        } else if !id.is_empty() && !id.ends_with('-') {
            id.push('-');
        }
    }
    id.truncate(64);
    let id = id.trim_end_matches('-');
    if is_kebab(id, 64) && id.len() >= 2 {
        id.to_owned()
    } else {
        "my-plugin".to_owned()
    }
}

fn readme(name: &str, about: &str) -> String {
    format!(
        "# {name}\n\n{about}\n\nThis is a plugin for Mood Code. `{MANIFEST_FILE}` says what it adds and what it may do.\n\n\
         Mood Code reads this folder as it is, so saving a file is enough to see a change. Plugins > Create a plugin\n\
         explains every field and every call. Before you share the folder as a Git repository, press Check plugin.\n"
    )
}

fn write_files(
    folder: &Path,
    kind: Kind,
    id: &str,
    name: &str,
    app_version: &str,
) -> AppResult<()> {
    let manifest = json!({
        "$schema": SCHEMA_URL,
        "manifestVersion": 1,
        "id": id,
        "name": name,
        "version": "0.1.0",
        "description": kind.about(),
        "engines": { "moodCode": format!(">={app_version}") },
        "permissions": kind.permissions(),
        "contributes": kind.contributes(name),
    });
    let manifest = format!("{}\n", serde_json::to_string_pretty(&manifest)?);
    std::fs::write(folder.join(MANIFEST_FILE), manifest)?;
    std::fs::write(folder.join("README.md"), readme(name, kind.about()))?;
    for (path, text) in kind.files() {
        let path = folder.join(path);
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        std::fs::write(path, text)?;
    }
    Ok(())
}

// Written beside the target and checked first, so a refused name or a full disk leaves no half plugin behind.
pub fn create(
    library: &Library,
    kind: Kind,
    name: &str,
    parent: &Path,
    app_version: &str,
) -> AppResult<PathBuf> {
    let name = name.trim();
    if name.is_empty() {
        return Err(AppError::msg("Give the plugin a name."));
    }
    let parent = parent
        .canonicalize()
        .map_err(|_| AppError::msg("The folder no longer exists."))?;
    let id = id_from(name);
    let target = parent.join(&id);
    if target.symlink_metadata().is_ok() {
        return Err(AppError::msg(format!(
            "There is already a “{id}” in that folder. Pick another name or folder."
        )));
    }
    let staging = tempfile::Builder::new()
        .prefix(".mood-plugin-")
        .tempdir_in(&parent)?;
    let folder = staging.path().join(&id);
    std::fs::create_dir(&folder)?;
    write_files(&folder, kind, &id, name, app_version)?;
    library.check_new(&folder)?;
    std::fs::rename(&folder, &target)?;
    Ok(target)
}

#[cfg(test)]
mod tests {
    use super::super::library::tests::Fixture;
    use super::*;

    const KINDS: [Kind; 6] = [
        Kind::Tool,
        Kind::Theme,
        Kind::IconTheme,
        Kind::Formatter,
        Kind::LanguageServer,
        Kind::Commands,
    ];

    #[test]
    fn every_template_is_a_valid_plugin_ready_to_share() {
        let fixture = Fixture::new();
        for kind in KINDS {
            let name = format!("My {kind:?}");
            let path = create(
                &fixture.library,
                kind,
                &name,
                fixture.temp.path(),
                env!("CARGO_PKG_VERSION"),
            )
            .unwrap();
            let id = fixture.library.adopt(&path).unwrap();
            assert_eq!(fixture.library.check(&id).unwrap(), [], "{kind:?}");
            assert_eq!(fixture.library.active(&id).unwrap().manifest.name, name);
        }
    }

    #[test]
    fn ids_come_from_names() {
        for (name, id) in [
            ("Todo list", "todo-list"),
            ("  Über – cool!! ", "ber-cool"),
            ("Тэмдэглэл", "my-plugin"),
            ("x", "my-plugin"),
            ("---", "my-plugin"),
        ] {
            assert_eq!(id_from(name), id, "{name}");
        }
        assert!(id_from(&"a b".repeat(60)).len() <= 64);
    }

    #[test]
    fn nothing_is_overwritten_or_left_behind() {
        let fixture = Fixture::new();
        let parent = fixture.temp.path().join("work");
        std::fs::create_dir_all(parent.join("notes")).unwrap();
        let make = |name: &str| create(&fixture.library, Kind::Tool, name, &parent, "0.2.3");
        assert!(make("Notes").is_err());
        assert!(make("TypeScript").is_err());
        assert!(make("  ").is_err());
        assert!(make(&"long ".repeat(40)).is_err());
        let left: Vec<_> = std::fs::read_dir(&parent)
            .unwrap()
            .map(|entry| entry.unwrap().file_name())
            .collect();
        assert_eq!(left, ["notes"]);
    }
}
