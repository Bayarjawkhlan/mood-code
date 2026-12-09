use std::collections::HashMap;
use std::path::{Component, Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::error::{AppError, AppResult};

// Catppuccin ships one theme per flavour; the light app themes get Latte instead of Mocha.
const LIGHT_VARIANTS: &[(&str, &str)] = &[("catppuccin-icons", "dist/latte/theme.json")];

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct Associations {
    file: Option<String>,
    folder: Option<String>,
    folder_expanded: Option<String>,
    #[serde(default)]
    file_extensions: HashMap<String, String>,
    #[serde(default)]
    file_names: HashMap<String, String>,
    #[serde(default)]
    folder_names: HashMap<String, String>,
    #[serde(default)]
    folder_names_expanded: HashMap<String, String>,
    #[serde(default)]
    language_ids: HashMap<String, String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Definition {
    icon_path: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ThemeFile {
    #[serde(default)]
    icon_definitions: HashMap<String, Definition>,
    #[serde(flatten)]
    dark: Associations,
    light: Option<Associations>,
}

#[derive(Serialize, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct IconTheme {
    pub file: Option<String>,
    pub folder: Option<String>,
    pub folder_expanded: Option<String>,
    pub file_extensions: HashMap<String, String>,
    pub file_names: HashMap<String, String>,
    pub folder_names: HashMap<String, String>,
    pub folder_names_expanded: HashMap<String, String>,
    pub language_ids: HashMap<String, String>,
    // Icon id to an absolute file path inside the theme's folder.
    pub icons: HashMap<String, String>,
}

fn lower(map: HashMap<String, String>) -> HashMap<String, String> {
    map.into_iter()
        .map(|(key, value)| (key.to_lowercase(), value))
        .collect()
}

fn overlay(base: &mut HashMap<String, String>, top: HashMap<String, String>) {
    *base = lower(std::mem::take(base));
    base.extend(lower(top));
}

// Resolves `iconPath` against the theme file's folder without following `..` out of the theme's own root.
fn resolve(root: &Path, theme_dir: &Path, icon: &str) -> Option<PathBuf> {
    let mut path = theme_dir.to_path_buf();
    for part in Path::new(icon).components() {
        match part {
            Component::CurDir => {}
            Component::ParentDir => {
                path.pop();
            }
            Component::Normal(name) => path.push(name),
            _ => return None,
        }
    }
    let is_image = path
        .extension()
        .is_some_and(|ext| ext.eq_ignore_ascii_case("svg") || ext.eq_ignore_ascii_case("png"));
    (path.starts_with(root) && is_image).then_some(path)
}

pub fn theme_file(theme: &str, binary: &str, scheme: &str) -> String {
    if scheme == "light"
        && let Some((_, light)) = LIGHT_VARIANTS.iter().find(|(id, _)| *id == theme)
    {
        return (*light).to_owned();
    }
    binary.to_owned()
}

pub fn load(root: &Path, relative: &str, scheme: &str) -> AppResult<IconTheme> {
    let path = root.join(relative);
    let text = std::fs::read_to_string(&path)
        .map_err(|error| AppError::msg(format!("Could not read the icon theme: {error}")))?;
    let parsed: ThemeFile = serde_json::from_str(&text)?;
    let theme_dir = path.parent().unwrap_or(root);
    let mut associations = parsed.dark;
    if scheme == "light"
        && let Some(light) = parsed.light
    {
        associations.file = light.file.or(associations.file);
        associations.folder = light.folder.or(associations.folder);
        associations.folder_expanded = light.folder_expanded.or(associations.folder_expanded);
        overlay(&mut associations.file_extensions, light.file_extensions);
        overlay(&mut associations.file_names, light.file_names);
        overlay(&mut associations.folder_names, light.folder_names);
        overlay(
            &mut associations.folder_names_expanded,
            light.folder_names_expanded,
        );
        overlay(&mut associations.language_ids, light.language_ids);
    }
    let icons = parsed
        .icon_definitions
        .into_iter()
        .filter_map(|(id, definition)| {
            let file = resolve(root, theme_dir, definition.icon_path.as_deref()?)?;
            Some((id, file.to_string_lossy().into_owned()))
        })
        .collect();
    Ok(IconTheme {
        file: associations.file,
        folder: associations.folder,
        folder_expanded: associations.folder_expanded,
        file_extensions: lower(associations.file_extensions),
        file_names: lower(associations.file_names),
        folder_names: lower(associations.folder_names),
        folder_names_expanded: lower(associations.folder_names_expanded),
        language_ids: associations.language_ids,
        icons,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    const THEME: &str = r#"{
        "iconDefinitions": {
            "_file": { "iconPath": "./icons/file.svg" },
            "ts": { "iconPath": "../icons/ts.svg" },
            "ts-light": { "iconPath": "../icons/ts-light.svg" },
            "escape": { "iconPath": "../../../etc/passwd.svg" },
            "font": { "fontCharacter": "\\E001" }
        },
        "file": "_file",
        "folder": "_folder",
        "fileExtensions": { "TS": "ts" },
        "fileNames": { "Dockerfile": "docker" },
        "languageIds": { "typescript": "ts" },
        "light": { "fileExtensions": { "ts": "ts-light" } }
    }"#;

    fn theme_root() -> tempfile::TempDir {
        let temp = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(temp.path().join("dist")).unwrap();
        std::fs::write(temp.path().join("dist/theme.json"), THEME).unwrap();
        temp
    }

    #[test]
    fn a_vs_code_icon_theme_maps_names_to_files_inside_its_folder() {
        let temp = theme_root();
        let theme = load(temp.path(), "dist/theme.json", "dark").unwrap();
        assert_eq!(theme.file.as_deref(), Some("_file"));
        assert_eq!(
            theme.file_extensions.get("ts").map(String::as_str),
            Some("ts")
        );
        assert_eq!(
            theme.file_names.get("dockerfile").map(String::as_str),
            Some("docker")
        );
        assert_eq!(
            theme.icons.get("ts"),
            Some(
                &temp
                    .path()
                    .join("icons/ts.svg")
                    .to_string_lossy()
                    .into_owned()
            )
        );
        assert_eq!(
            theme.icons.get("_file"),
            Some(
                &temp
                    .path()
                    .join("dist/icons/file.svg")
                    .to_string_lossy()
                    .into_owned()
            )
        );
        assert!(!theme.icons.contains_key("escape"));
        assert!(!theme.icons.contains_key("font"));
    }

    #[test]
    fn the_light_section_overrides_for_light_app_themes() {
        let temp = theme_root();
        let theme = load(temp.path(), "dist/theme.json", "light").unwrap();
        assert_eq!(
            theme.file_extensions.get("ts").map(String::as_str),
            Some("ts-light")
        );
        assert_eq!(
            theme_file("catppuccin-icons", "dist/mocha/theme.json", "light"),
            "dist/latte/theme.json"
        );
        assert_eq!(theme_file("symbols", "a.json", "light"), "a.json");
    }
}
