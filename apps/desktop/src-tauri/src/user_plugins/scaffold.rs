use std::path::{Path, PathBuf};

use serde::Deserialize;

use super::library::Library;
use super::manifest::{MANIFEST_FILE, is_kebab};
use crate::error::{AppError, AppResult};

const SCHEMA_URL: &str = "https://raw.githubusercontent.com/bayarjawkhlan/mood-code/main/examples/plugins/mood-plugin.schema.json";

#[derive(Deserialize, Clone, Copy, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum Kind {
    Tool,
    Theme,
    IconTheme,
    Formatter,
    LanguageServer,
    Commands,
    Templates,
}

// The example plugins of the repository are the templates, so what a new plugin starts from is tested as they are.
struct Template {
    manifest: &'static str,
    // The example's own name, which the new plugin's takes the place of.
    id: &'static str,
    name: &'static str,
    files: &'static [(&'static str, &'static str)],
}

macro_rules! example {
    ($id:literal, $name:literal, [$($file:literal),* $(,)?]) => {
        Template {
            manifest: include_str!(concat!("../../../../../examples/plugins/", $id, "/mood-plugin.json")),
            id: $id,
            name: $name,
            files: &[$((
                $file,
                include_str!(concat!("../../../../../examples/plugins/", $id, "/", $file)),
            )),*],
        }
    };
}

impl Kind {
    fn template(self) -> Template {
        match self {
            Self::Tool => example!(
                "todo-list",
                "Todo list",
                ["index.html", "main.js", "style.css"]
            ),
            Self::Theme => example!("quiet-dark", "Quiet dark", ["themes/dark.json"]),
            Self::IconTheme => example!(
                "plain-icons",
                "Plain icons",
                [
                    "icons/theme.json",
                    "icons/file.svg",
                    "icons/text.svg",
                    "icons/folder.svg",
                    "icons/folder-open.svg",
                ]
            ),
            Self::Formatter => example!("trim-spaces", "Trim spaces", ["format.mjs"]),
            Self::LanguageServer => example!("todo-server", "Todo server", ["server.mjs"]),
            Self::Commands => example!("review-prompts", "Review prompts", ["prompts/review.md"]),
            Self::Templates => example!(
                "release-helper",
                "Release helper",
                [
                    "bots/release-notes.json",
                    "automations/dependency-report.md"
                ]
            ),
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

fn readme(name: &str) -> String {
    format!(
        "# {name}\n\nThis is a plugin for Mood Code. `{MANIFEST_FILE}` says what it adds and what it may do.\n\n\
         Mood Code reads this folder as it is, so saving a file is enough to see a change. Plugins > Add plugin >\n\
         Create a plugin explains every field and every call. Before you share the folder as a Git repository, press\n\
         Check plugin.\n"
    )
}

// Replaced in the text, not parsed and written again, so the file keeps the order and the shape people read.
fn manifest_text(
    template: &Template,
    id: &str,
    name: &str,
    app_version: &str,
) -> AppResult<String> {
    let quoted = |text: &str| serde_json::to_string(text);
    Ok(template
        .manifest
        .replace("../mood-plugin.schema.json", SCHEMA_URL)
        .replacen(
            &format!("\"id\": {}", quoted(template.id)?),
            &format!("\"id\": {}", quoted(id)?),
            1,
        )
        .replace(&quoted(template.name)?, &quoted(name)?)
        .replacen("\"version\": \"1.0.0\"", "\"version\": \"0.1.0\"", 1)
        .replacen(">=0.2.3", &format!(">={app_version}"), 1))
}

fn write_files(
    folder: &Path,
    kind: Kind,
    id: &str,
    name: &str,
    app_version: &str,
) -> AppResult<()> {
    let template = kind.template();
    let manifest = manifest_text(&template, id, name, app_version)?;
    std::fs::write(folder.join(MANIFEST_FILE), manifest)?;
    std::fs::write(folder.join("README.md"), readme(name))?;
    for (path, text) in template.files {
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

    const KINDS: [Kind; 7] = [
        Kind::Tool,
        Kind::Theme,
        Kind::IconTheme,
        Kind::Formatter,
        Kind::LanguageServer,
        Kind::Commands,
        Kind::Templates,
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
            let manifest = fixture.library.active(&id).unwrap().manifest.clone();
            assert_eq!((manifest.name, manifest.version.as_str()), (name, "0.1.0"));
            let text = std::fs::read_to_string(path.join(MANIFEST_FILE)).unwrap();
            assert!(text.contains(SCHEMA_URL), "{kind:?}");
            assert!(text.contains(&format!(">={}", env!("CARGO_PKG_VERSION"))));
            assert!(!text.contains(kind.template().name), "{kind:?}");
        }
    }

    #[test]
    fn every_example_is_valid_and_is_a_template() {
        let examples = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../examples/plugins");
        let fixture = Fixture::new();
        let mut names = Vec::new();
        for entry in std::fs::read_dir(&examples).unwrap() {
            let path = entry.unwrap().path();
            if path.is_dir() {
                let id = fixture.library.adopt(&path).unwrap();
                assert_eq!(fixture.library.check(&id).unwrap(), [], "{id}");
                assert_eq!(path.file_name().unwrap().to_str(), Some(id.as_str()));
                names.push(id);
            }
        }
        names.sort();
        let mut templates = KINDS.map(|kind| kind.template().id);
        templates.sort_unstable();
        assert_eq!(names, templates);
    }

    #[test]
    fn a_name_with_quotes_stays_one_value() {
        let fixture = Fixture::new();
        let name = "A \"b\", \\ c";
        let parent = fixture.temp.path();
        let path = create(&fixture.library, Kind::Tool, name, parent, "0.2.3").unwrap();
        let id = fixture.library.adopt(&path).unwrap();
        assert_eq!(fixture.library.active(&id).unwrap().manifest.name, name);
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
