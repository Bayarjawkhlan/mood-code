use std::path::Path;

use serde::Serialize;

use super::catalog::{CATALOG, Install};
use crate::error::AppResult;

#[derive(Serialize, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Adopted {
    pub plugin: &'static str,
    pub tool: &'static str,
}

// Language server downloads from before plugins, and the plugin tool that now owns each.
const LANGUAGE_SERVER_DIRS: &[(&str, &str)] = &[
    ("typescript-language-server", "typescript-language-server"),
    ("typescript", "typescript-language-server"),
];

fn adopt_dir(from: &Path, to: &Path) -> AppResult<bool> {
    if !from.is_dir() || to.exists() {
        return Ok(false);
    }
    if let Some(parent) = to.parent() {
        std::fs::create_dir_all(parent)?;
    }
    std::fs::rename(from, to)?;
    Ok(true)
}

fn remove_if_empty(dir: &Path) {
    if std::fs::read_dir(dir).is_ok_and(|mut entries| entries.next().is_none()) {
        let _ = std::fs::remove_dir(dir);
    }
}

// Moves tools downloaded before plugins existed into their plugin's folder, so nothing is downloaded twice. A folder
// whose plugin already has that tool is left where it is rather than overwritten.
pub fn adopt(data_dir: &Path) -> AppResult<Vec<Adopted>> {
    let plugins = data_dir.join("plugins");
    let formatters = data_dir.join("formatters");
    let mut adopted = Vec::new();
    for plugin in CATALOG {
        for tool in plugin.tools {
            let Install::Download(download) = &tool.install else {
                continue;
            };
            let dirs = download
                .arm
                .iter()
                .chain(download.intel.iter())
                .map(|release| release.dir);
            let mut moved = false;
            for dir in dirs {
                moved |= adopt_dir(&formatters.join(dir), &plugins.join(plugin.id).join(dir))?;
            }
            if moved {
                adopted.push(Adopted {
                    plugin: plugin.id,
                    tool: tool.id,
                });
            }
        }
    }
    let servers = data_dir.join("language-servers");
    for (dir, tool) in LANGUAGE_SERVER_DIRS {
        let moved = adopt_dir(&servers.join(dir), &plugins.join("typescript").join(dir))?;
        let item = Adopted {
            plugin: "typescript",
            tool,
        };
        if moved && !adopted.contains(&item) {
            adopted.push(item);
        }
    }
    remove_if_empty(&formatters);
    remove_if_empty(&servers);
    Ok(adopted)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn file(path: &Path) {
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, "bin").unwrap();
    }

    #[test]
    fn downloaded_formatters_move_into_their_language_plugin() {
        let temp = tempfile::tempdir().unwrap();
        let data = temp.path();
        file(&data.join("formatters/ruff/0.17.6/ruff"));
        file(&data.join("formatters/shfmt/3.15.0/shfmt"));
        file(&data.join("language-servers/typescript-language-server/6.1.0/lib/cli.mjs"));
        file(&data.join("language-servers/typescript/6.0.3/lib/tsserver.js"));

        let adopted = adopt(data).unwrap();
        assert_eq!(
            adopted,
            vec![
                Adopted {
                    plugin: "python",
                    tool: "ruff"
                },
                Adopted {
                    plugin: "shell",
                    tool: "shfmt"
                },
                Adopted {
                    plugin: "typescript",
                    tool: "typescript-language-server"
                },
            ]
        );
        assert!(data.join("plugins/python/ruff/0.17.6/ruff").is_file());
        assert!(data.join("plugins/shell/shfmt/3.15.0/shfmt").is_file());
        assert!(
            data.join("plugins/typescript/typescript/6.0.3/lib/tsserver.js")
                .is_file()
        );
        assert!(!data.join("formatters").exists());
        assert!(!data.join("language-servers").exists());
        assert!(adopt(data).unwrap().is_empty());
    }

    #[test]
    fn a_tool_the_plugin_already_has_is_not_overwritten() {
        let temp = tempfile::tempdir().unwrap();
        let data = temp.path();
        file(&data.join("formatters/ruff/0.1.0/ruff"));
        file(&data.join("plugins/python/ruff/0.17.6/ruff"));
        assert!(adopt(data).unwrap().is_empty());
        assert!(data.join("formatters/ruff/0.1.0/ruff").is_file());
        assert!(data.join("plugins/python/ruff/0.17.6/ruff").is_file());
    }

    #[test]
    fn nothing_to_adopt_is_fine() {
        let temp = tempfile::tempdir().unwrap();
        assert!(adopt(temp.path()).unwrap().is_empty());
    }
}
