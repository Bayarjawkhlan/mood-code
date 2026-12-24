use std::path::Path;

use ec4rs::property::{
    EndOfLine, FinalNewline, IndentSize, IndentStyle, MaxLineLen, TabWidth, TrimTrailingWs,
};
use ec4rs::{ConfigParser, Properties, PropertiesSource};
use serde::Serialize;

use crate::error::{AppResult, blocking};

const FILE_NAME: &str = ".editorconfig";
const MAX_CONFIG_BYTES: u64 = 256 * 1024;

#[derive(Serialize, Default, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct EditorConfig {
    indent_style: Option<&'static str>,
    indent_size: Option<usize>,
    tab_width: Option<usize>,
    line_ending: Option<&'static str>,
    final_newline: Option<bool>,
    trim_trailing_spaces: Option<bool>,
    max_line_length: Option<usize>,
}

fn is_readable(line: &str) -> bool {
    let line = line.trim();
    line.starts_with(['[', '#', ';'])
        || line
            .split_once('=')
            .is_some_and(|(key, value)| !key.trim().is_empty() && !value.trim().is_empty())
}

fn parse(text: &str) -> Option<ConfigParser<std::io::BufReader<std::io::Cursor<String>>>> {
    // The parser gives up on the whole file at the first line it cannot read.
    let lines: Vec<&str> = text
        .trim_start_matches('\u{feff}')
        .lines()
        .filter(|line| is_readable(line))
        .collect();
    ConfigParser::new_buffered(std::io::Cursor::new(lines.join("\n"))).ok()
}

fn read_config(folder: &Path) -> Option<String> {
    let path = folder.join(FILE_NAME);
    let meta = std::fs::metadata(&path).ok()?;
    if !meta.is_file() || meta.len() > MAX_CONFIG_BYTES {
        return None;
    }
    Some(String::from_utf8_lossy(&crate::system::guarded::read(&path).ok()?).into_owned())
}

fn properties_of(path: &Path) -> Properties {
    let mut configs = Vec::new();
    for folder in path.ancestors().skip(1) {
        let Some(parser) = read_config(folder).as_deref().and_then(parse) else {
            continue;
        };
        let is_root = parser.is_root;
        configs.push((folder, parser));
        if is_root {
            break;
        }
    }
    let mut properties = Properties::new();
    for (folder, mut parser) in configs.into_iter().rev() {
        let relative = path.strip_prefix(folder).unwrap_or(path);
        // Only lines the parser cannot read fail, and those are gone.
        let _ = parser.apply_to(&mut properties, relative);
    }
    properties.use_fallbacks();
    properties
}

fn config_of(path: &Path) -> EditorConfig {
    let properties = properties_of(path);
    let positive = |value: usize| (value > 0).then_some(value);
    let tab_width = match properties.get::<TabWidth>() {
        Ok(TabWidth::Value(value)) => positive(value),
        _ => None,
    };
    EditorConfig {
        indent_style: match properties.get::<IndentStyle>() {
            Ok(IndentStyle::Tabs) => Some("tab"),
            Ok(IndentStyle::Spaces) => Some("space"),
            _ => None,
        },
        indent_size: match properties.get::<IndentSize>() {
            Ok(IndentSize::Value(value)) => positive(value),
            Ok(IndentSize::UseTabWidth) => tab_width,
            _ => None,
        },
        tab_width,
        line_ending: match properties.get::<EndOfLine>() {
            Ok(EndOfLine::Lf) => Some("lf"),
            Ok(EndOfLine::CrLf) => Some("crlf"),
            _ => None,
        },
        final_newline: match properties.get::<FinalNewline>() {
            Ok(FinalNewline::Value(value)) => Some(value),
            _ => None,
        },
        trim_trailing_spaces: match properties.get::<TrimTrailingWs>() {
            Ok(TrimTrailingWs::Value(value)) => Some(value),
            _ => None,
        },
        max_line_length: match properties.get::<MaxLineLen>() {
            Ok(MaxLineLen::Value(value)) => positive(value),
            _ => None,
        },
    }
}

#[tauri::command]
pub async fn editor_config(path: String) -> AppResult<EditorConfig> {
    blocking(move || Ok(config_of(Path::new(&path)))).await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn write(root: &Path, relative: &str, text: &str) {
        let path = root.join(relative);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, text).unwrap();
    }

    #[test]
    fn nearest_file_wins_up_to_the_root() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        write(root, ".editorconfig", "[*]\nmax_line_length = 99\n");
        write(
            root,
            "app/.editorconfig",
            "root = true\n\n[*]\nindent_style = space\nindent_size = 4\nend_of_line = crlf\ninsert_final_newline = true\n\n[*.{md,txt}]\ntrim_trailing_whitespace = false\n\n[Makefile]\nindent_style = tab\n",
        );
        write(
            root,
            "app/web/.editorconfig",
            "[src/**.ts]\nindent_size = 2\n",
        );

        let ts = config_of(&root.join("app/web/src/a/b.ts"));
        assert_eq!(ts.indent_style, Some("space"));
        assert_eq!(ts.indent_size, Some(2));
        assert_eq!(ts.line_ending, Some("crlf"));
        assert_eq!(ts.final_newline, Some(true));
        assert_eq!(ts.trim_trailing_spaces, None);
        assert_eq!(ts.max_line_length, None);

        assert_eq!(config_of(&root.join("app/web/b.ts")).indent_size, Some(4));
        assert_eq!(
            config_of(&root.join("app/README.md")).trim_trailing_spaces,
            Some(false)
        );
        assert_eq!(
            config_of(&root.join("app/Makefile")).indent_style,
            Some("tab")
        );
        assert_eq!(config_of(&root.join("b.ts")).max_line_length, Some(99));
    }

    #[test]
    fn sections_match_names_ranges_and_folders() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        write(
            root,
            ".editorconfig",
            "root = true\n[{package.json,*.yml}]\nindent_size = 2\n[lib/**.js]\nindent_size = 3\n[/top.js]\nindent_size = 5\n[file{1..3}.c]\nindent_size = 6\n[[!ab]x.go]\nindent_size = 7\n",
        );
        let size = |relative: &str| config_of(&root.join(relative)).indent_size;
        assert_eq!(size("deep/package.json"), Some(2));
        assert_eq!(size("deep/ci.yml"), Some(2));
        assert_eq!(size("lib/a/b.js"), Some(3));
        assert_eq!(size("top.js"), Some(5));
        assert_eq!(size("deep/top.js"), None);
        assert_eq!(size("file2.c"), Some(6));
        assert_eq!(size("file4.c"), None);
        assert_eq!(size("cx.go"), Some(7));
        assert_eq!(size("ax.go"), None);
    }

    #[test]
    fn broken_lines_unset_and_off_do_not_stop_the_rest() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        write(
            root,
            ".editorconfig",
            "\u{feff}ROOT = TRUE\r\nwhat is this\r\n[*]\r\nindent_size =\r\nindent_style = tab\r\ntab_width = 8\r\nmax_line_length = 80\r\ninsert_final_newline = maybe\r\n[*.go]\r\nmax_line_length = off\r\nindent_style = unset\r\n",
        );
        let c = config_of(&root.join("a.c"));
        assert_eq!(c.indent_style, Some("tab"));
        assert_eq!(c.indent_size, Some(8));
        assert_eq!(c.tab_width, Some(8));
        assert_eq!(c.max_line_length, Some(80));
        assert_eq!(c.final_newline, None);
        let go = config_of(&root.join("a.go"));
        assert_eq!(go.max_line_length, None);
        assert_eq!(go.indent_style, None);
    }

    #[test]
    fn no_file_says_nothing() {
        let dir = tempfile::tempdir().unwrap();
        write(dir.path(), ".editorconfig", "root = true\n");
        assert_eq!(config_of(&dir.path().join("a.ts")), EditorConfig::default());
    }
}
