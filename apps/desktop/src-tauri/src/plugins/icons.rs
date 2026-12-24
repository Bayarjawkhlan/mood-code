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
    let text = std::fs::read_to_string(root.join(relative))
        .map_err(|error| AppError::msg(format!("Could not read the icon theme: {error}")))?;
    parse(root, relative, &text, scheme)
}

pub fn parse(root: &Path, relative: &str, text: &str, scheme: &str) -> AppResult<IconTheme> {
    let path = root.join(relative);
    let parsed: ThemeFile = serde_json::from_str(text)?;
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

const SETI_FONT: &str = "styles/_fonts/seti/seti.svg";
const SETI_COLOR_FILES: &[&str] = &["styles/ui-variables.less", "styles/default-theme.less"];
const SETI_OUT: &str = "mood-code-icons";
// VS Code shows Seti's font at 150% of the text; a box this share of the em, around its centre, matches that size.
const SETI_BOX: f64 = 0.85;
const MAX_ALIAS_DEPTH: usize = 8;

struct Glyph {
    advance: f64,
    path: String,
}

struct Font {
    em: f64,
    ascent: f64,
    glyphs: HashMap<String, Glyph>,
}

fn attribute<'a>(tag: &'a str, name: &str) -> Option<&'a str> {
    let start = tag.find(&format!(" {name}=\""))? + name.len() + 3;
    let end = tag[start..].find('"')?;
    Some(&tag[start..start + end])
}

fn number(tag: &str, name: &str) -> Option<f64> {
    attribute(tag, name)?.trim().parse().ok()
}

// Path data goes into the SVG as is, so anything beyond numbers and commands drops the glyph.
fn is_path_data(path: &str) -> bool {
    path.chars().all(|c| {
        c.is_ascii_alphanumeric() || matches!(c, ' ' | '.' | ',' | '-' | '+' | '\n' | '\r' | '\t')
    })
}

fn parse_font(text: &str) -> Font {
    let tag_of = |name: &str| {
        let start = text.find(&format!("<{name} "))?;
        let end = text[start..].find('>')?;
        Some(text[start..start + end].replace(['\n', '\r', '\t'], " "))
    };
    let default_advance = tag_of("font")
        .and_then(|tag| number(&tag, "horiz-adv-x"))
        .unwrap_or(1000.0);
    let face = tag_of("font-face").unwrap_or_default();
    let em = number(&face, "units-per-em").unwrap_or(1000.0);
    let ascent = number(&face, "ascent").unwrap_or(em);
    let mut glyphs = HashMap::new();
    for chunk in text.split("<glyph").skip(1) {
        let Some(end) = chunk.find('>') else { continue };
        let tag = format!(" {}", chunk[..end].replace(['\n', '\r', '\t'], " "));
        let (Some(name), Some(path)) = (attribute(&tag, "glyph-name"), attribute(&tag, "d")) else {
            continue;
        };
        if !is_path_data(path) {
            continue;
        }
        glyphs.insert(
            name.to_owned(),
            Glyph {
                advance: number(&tag, "horiz-adv-x").unwrap_or(default_advance),
                path: path.to_owned(),
            },
        );
    }
    Font { em, ascent, glyphs }
}

fn parse_colors(text: &str) -> HashMap<String, String> {
    let Ok(pattern) = regex::Regex::new(r"(?m)^@([\w-]+):\s*(#[0-9a-fA-F]{6}|@[\w-]+)\s*;") else {
        return HashMap::new();
    };
    let raw: HashMap<&str, &str> = pattern
        .captures_iter(text)
        .filter_map(|found| Some((found.get(1)?.as_str(), found.get(2)?.as_str())))
        .collect();
    raw.keys()
        .filter_map(|name| {
            let mut value = raw.get(name)?;
            for _ in 0..MAX_ALIAS_DEPTH {
                let Some(alias) = value.strip_prefix('@') else {
                    break;
                };
                value = raw.get(alias)?;
            }
            value
                .starts_with('#')
                .then(|| ((*name).to_owned(), value.to_lowercase()))
        })
        .collect()
}

struct Mapping {
    default: (String, String),
    // Pattern (`.js` for an extension, otherwise a file name), icon and colour variable, in file order.
    entries: Vec<(String, String, String)>,
}

// The same reading VS Code's own Seti build does of this file.
fn parse_mapping(text: &str) -> Mapping {
    let entries = regex::Regex::new(
        r#"\.icon-(?:set|partial)\(['"]([\w\-.+]+)['"],\s*['"]([\w-]+)['"],\s*@([\w-]+)\)"#,
    )
    .map(|pattern| {
        pattern
            .captures_iter(text)
            .filter_map(|found| {
                Some((
                    found.get(1)?.as_str().to_owned(),
                    found.get(2)?.as_str().to_owned(),
                    found.get(3)?.as_str().to_owned(),
                ))
            })
            .collect()
    })
    .unwrap_or_default();
    let default = regex::Regex::new(r#"\.icon\(['"]default['"],\s*@([\w-]+)\)"#)
        .ok()
        .and_then(|pattern| {
            pattern
                .captures(text)?
                .get(1)
                .map(|color| color.as_str().to_owned())
        })
        .unwrap_or_else(|| "white".to_owned());
    Mapping {
        default: ("default".to_owned(), default),
        entries,
    }
}

// VS Code's Seti darkens every colour by a tenth for light themes.
fn darken(hex: &str) -> String {
    let channel = |at: usize| {
        let value = u8::from_str_radix(hex.get(at..at + 2).unwrap_or("00"), 16).unwrap_or(0);
        (f64::from(value) * 0.9).round() as u8
    };
    format!("#{:02x}{:02x}{:02x}", channel(1), channel(3), channel(5))
}

fn glyph_svg(font: &Font, glyph: &Glyph, color: &str) -> String {
    let side = font.em * SETI_BOX;
    let x = glyph.advance / 2.0 - side / 2.0;
    let y = font.ascent - font.em / 2.0 - side / 2.0;
    format!(
        r#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="{x} {y} {side} {side}"><path fill="{color}" transform="matrix(1 0 0 -1 0 {ascent})" d="{path}"/></svg>"#,
        ascent = font.ascent,
        path = glyph.path,
    )
}

// Another window may write the same icon at once, so each file arrives whole by a rename.
fn write_once(path: &Path, contents: &str) -> AppResult<()> {
    if path.is_file() {
        return Ok(());
    }
    let temp = path.with_extension(format!("{}.tmp", uuid::Uuid::new_v4()));
    std::fs::write(&temp, contents)?;
    std::fs::rename(&temp, path).inspect_err(|_| {
        let _ = std::fs::remove_file(&temp);
    })?;
    Ok(())
}

// Seti's icons are glyphs of a font, coloured per file type; each glyph and colour pair becomes one SVG file.
pub fn load_seti(root: &Path, mapping_file: &str, scheme: &str) -> AppResult<IconTheme> {
    let read = |relative: &str| {
        std::fs::read_to_string(root.join(relative))
            .map_err(|error| AppError::msg(format!("Could not read the Seti icon theme: {error}")))
    };
    let mapping = parse_mapping(&read(mapping_file)?);
    let font = parse_font(&read(SETI_FONT)?);
    let mut color_text = String::new();
    for file in SETI_COLOR_FILES {
        color_text.push_str(&read(file)?);
        color_text.push('\n');
    }
    let colors = parse_colors(&color_text);
    let fallback = colors
        .get("white")
        .cloned()
        .unwrap_or_else(|| "#d4d7d6".to_owned());
    let out = root.join(SETI_OUT);
    std::fs::create_dir_all(&out)?;

    let mut theme = IconTheme::default();
    let mut icon_id = |icon: &str, color: &str| -> AppResult<Option<String>> {
        let Some(glyph) = font.glyphs.get(icon) else {
            return Ok(None);
        };
        let hex = colors.get(color).unwrap_or(&fallback);
        let hex = if scheme == "light" {
            darken(hex)
        } else {
            hex.clone()
        };
        let id = format!("{icon}_{}", hex.trim_start_matches('#'));
        if !theme.icons.contains_key(&id) {
            let path = out.join(format!("{id}.svg"));
            write_once(&path, &glyph_svg(&font, glyph, &hex))?;
            theme
                .icons
                .insert(id.clone(), path.to_string_lossy().into_owned());
        }
        Ok(Some(id))
    };
    let (default_icon, default_color) = &mapping.default;
    let default = icon_id(default_icon, default_color)?;
    let mut file_extensions = HashMap::new();
    let mut file_names = HashMap::new();
    for (pattern, icon, color) in &mapping.entries {
        let Some(id) = icon_id(icon, color)? else {
            continue;
        };
        match pattern.strip_prefix('.') {
            Some(extension) => file_extensions.insert(extension.to_lowercase(), id),
            None => file_names.insert(pattern.to_lowercase(), id),
        };
    }
    theme.file = default;
    theme.file_extensions = file_extensions;
    theme.file_names = file_names;
    Ok(theme)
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

    const SETI_MAPPING: &str = r#"
.title {
  .icon("default", @white);
}
.icon-set(".js", "javascript", @yellow);
.icon-set('.TS', 'typescript', @seti-primary);
.icon-partial("Dockerfile", "docker", @blue);
.icon-set(".odd", "missing-glyph", @red);
.icon-set(".evil", "evil", @red);
"#;

    const SETI_FONT_FILE: &str = r#"<svg xmlns="http://www.w3.org/2000/svg"><defs>
<font id="seti" horiz-adv-x="1200">
  <font-face font-family="seti"
    units-per-em="1000" ascent="1000"
    descent="0" />
  <glyph glyph-name="default" unicode="&#xE023;" horiz-adv-x="1000" d="M100 100L900 900z" />
  <glyph glyph-name="javascript"
    unicode="&#xE001;"
    horiz-adv-x="1000" d="M200 200L800 800z" />
  <glyph glyph-name="typescript" unicode="&#xE002;" d="M0 0L10 10z" />
  <glyph glyph-name="docker" unicode="&#xE003;" horiz-adv-x="1000" d="M1 1H2V3z" />
  <glyph glyph-name="evil" unicode="&#xE004;" horiz-adv-x="1000" d="M0 0&lt;script" />
</font></defs></svg>"#;

    fn seti_root() -> tempfile::TempDir {
        let temp = tempfile::tempdir().unwrap();
        let write = |relative: &str, text: &str| {
            let path = temp.path().join(relative);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, text).unwrap();
        };
        write("styles/components/icons/mapping.less", SETI_MAPPING);
        write(SETI_FONT, SETI_FONT_FILE);
        write(
            "styles/ui-variables.less",
            "@white: #d4d7d6;\n@blue: #519aba;\n@yellow: #CBCB41;\n@red: #cc3e44;\n@text: @white;\n",
        );
        write("styles/default-theme.less", "@seti-primary: @blue;\n");
        temp
    }

    #[test]
    fn seti_glyphs_become_coloured_svgs_mapped_like_vs_code() {
        let temp = seti_root();
        let theme = load_seti(temp.path(), "styles/components/icons/mapping.less", "dark").unwrap();
        assert_eq!(theme.file.as_deref(), Some("default_d4d7d6"));
        assert_eq!(
            theme.file_extensions.get("js").map(String::as_str),
            Some("javascript_cbcb41")
        );
        assert_eq!(
            theme.file_extensions.get("ts").map(String::as_str),
            Some("typescript_519aba")
        );
        assert_eq!(
            theme.file_names.get("dockerfile").map(String::as_str),
            Some("docker_519aba")
        );
        assert!(!theme.file_extensions.contains_key("odd"));
        assert!(!theme.file_extensions.contains_key("evil"));

        let js = std::fs::read_to_string(&theme.icons["javascript_cbcb41"]).unwrap();
        assert_eq!(
            js,
            r##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="75 75 850 850"><path fill="#cbcb41" transform="matrix(1 0 0 -1 0 1000)" d="M200 200L800 800z"/></svg>"##
        );
        let wide = std::fs::read_to_string(&theme.icons["typescript_519aba"]).unwrap();
        assert!(wide.contains(r#"viewBox="175 75 850 850""#), "{wide}");
        assert!(
            theme
                .icons
                .values()
                .all(|path| Path::new(path).starts_with(temp.path().join(SETI_OUT)))
        );
    }

    #[test]
    fn seti_on_a_light_theme_darkens_each_colour_by_a_tenth() {
        let temp = seti_root();
        let theme =
            load_seti(temp.path(), "styles/components/icons/mapping.less", "light").unwrap();
        assert_eq!(darken("#cbcb41"), "#b7b73b");
        assert_eq!(
            theme.file_extensions.get("js").map(String::as_str),
            Some("javascript_b7b73b")
        );
        let again =
            load_seti(temp.path(), "styles/components/icons/mapping.less", "light").unwrap();
        assert_eq!(again, theme);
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
