use std::path::Path;

use serde::Deserialize;
use tokio::process::Command;

pub const FILE_ENV: &str = "MOOD_CODE_FILE";

#[derive(Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CustomFormatter {
    pub id: String,
    pub name: String,
    pub file_types: Vec<String>,
    pub command: String,
    pub enabled: bool,
}

// `.ts` matches by the end of the file name (so `.d.ts` works too); anything else is an exact file name.
pub fn matches(file_types: &[String], path: &Path) -> bool {
    let Some(name) = path
        .file_name()
        .map(|name| name.to_string_lossy().to_lowercase())
    else {
        return false;
    };
    file_types.iter().any(|entry| {
        let entry = entry.trim().trim_start_matches('*').to_lowercase();
        if entry.is_empty() {
            return false;
        }
        if entry.starts_with('.') {
            name.len() > entry.len() && name.ends_with(&entry)
        } else {
            name == entry
        }
    })
}

const PLACEHOLDER: &str = "{file}";

#[derive(Clone, Copy, PartialEq)]
enum Quote {
    None,
    Single,
    Double,
}

// The path never enters the shell string: each `{file}` becomes a read of an environment variable, quoted to fit
// where it stands, so the value is one word that is never split, globbed or re-parsed.
pub fn shell_script(command: &str) -> String {
    let mut script = String::with_capacity(command.len());
    let mut quote = Quote::None;
    let mut rest = command;
    while let Some(next) = rest.chars().next() {
        if let Some(after) = rest.strip_prefix(PLACEHOLDER) {
            script.push_str(&match quote {
                Quote::None => format!("\"${{{FILE_ENV}}}\""),
                Quote::Double => format!("${{{FILE_ENV}}}"),
                Quote::Single => format!("'\"${{{FILE_ENV}}}\"'"),
            });
            rest = after;
            continue;
        }
        let mut taken = next.len_utf8();
        match (quote, next) {
            (Quote::None | Quote::Double, '\\') => {
                taken += rest[taken..].chars().next().map_or(0, char::len_utf8);
            }
            (Quote::None, '\'') => quote = Quote::Single,
            (Quote::None, '"') => quote = Quote::Double,
            (Quote::Single, '\'') | (Quote::Double, '"') => quote = Quote::None,
            _ => {}
        }
        script.push_str(&rest[..taken]);
        rest = &rest[taken..];
    }
    script
}

pub fn command(formatter: &CustomFormatter, path: &Path, cwd: &Path) -> Command {
    let mut command = Command::new("/bin/sh");
    command
        .arg("-c")
        .arg(shell_script(&formatter.command))
        .env(FILE_ENV, path)
        .current_dir(cwd);
    command
}

#[cfg(test)]
mod tests {
    use super::*;

    fn types(list: &[&str]) -> Vec<String> {
        list.iter().map(|entry| (*entry).to_owned()).collect()
    }

    #[test]
    fn extensions_and_exact_names_match() {
        let list = types(&[".ts", " .TSX", "Dockerfile", "*.md", ".d.ts"]);
        assert!(matches(&list, Path::new("/p/src/app.ts")));
        assert!(matches(&list, Path::new("/p/src/App.tsx")));
        assert!(matches(&list, Path::new("/p/Dockerfile")));
        assert!(matches(&list, Path::new("/p/README.md")));
        assert!(matches(&list, Path::new("/p/types.d.ts")));
        assert!(!matches(&list, Path::new("/p/app.js")));
        assert!(!matches(&list, Path::new("/p/Dockerfile.dev")));
        assert!(!matches(&list, Path::new("/p/.ts")));
        assert!(!matches(&types(&["", "  "]), Path::new("/p/a.ts")));
    }

    #[test]
    fn file_placeholders_are_quoted_for_where_they_stand() {
        assert_eq!(
            shell_script("black -q --stdin-filename {file} -"),
            "black -q --stdin-filename \"${MOOD_CODE_FILE}\" -"
        );
        assert_eq!(shell_script("fmt \"{file}\""), "fmt \"${MOOD_CODE_FILE}\"");
        assert_eq!(
            shell_script("fmt '{file}'"),
            "fmt ''\"${MOOD_CODE_FILE}\"''"
        );
        assert_eq!(
            shell_script("fmt \"--name={file}\" '--f={file}'"),
            "fmt \"--name=${MOOD_CODE_FILE}\" '--f='\"${MOOD_CODE_FILE}\"''"
        );
        assert_eq!(shell_script("fmt \\{file}"), "fmt \\{file}");
        assert_eq!(shell_script("cat"), "cat");
    }

    fn argv(command: &str, file: &str) -> Vec<String> {
        let output = std::process::Command::new("/bin/sh")
            .arg("-c")
            .arg(shell_script(command))
            .env(FILE_ENV, file)
            .current_dir(env!("CARGO_MANIFEST_DIR"))
            .output()
            .unwrap();
        assert!(output.status.success(), "{command}: {output:?}");
        let printed = String::from_utf8(output.stdout).unwrap();
        printed
            .split('\0')
            .filter(|arg| !arg.is_empty())
            .map(str::to_owned)
            .collect()
    }

    #[test]
    fn every_quoting_of_file_passes_the_path_as_one_untouched_argument() {
        let names = [
            "plain.ts",
            "a b.ts",
            "a --config=/tmp/x.ts",
            "-rf",
            "--help",
            "it's.ts",
            "say \"hi\".ts",
            "$HOME.ts",
            "${PATH}",
            "`id`.ts",
            "$(id).ts",
            "*",
            "src/*.rs",
            "[ab]?.ts",
            "back\\slash.ts",
            "tab\there.ts",
            "line\nbreak.ts",
            "~/x.ts",
        ];
        let command = concat!(
            "printf '%s\\0' {file} --stdin-filename={file} \"{file}\" \"--f={file}\"",
            " '{file}' '--f={file}' \"a\\\"{file}\\\"b\" x{file}y"
        );
        for name in names {
            assert_eq!(
                argv(command, name),
                [
                    name.to_owned(),
                    format!("--stdin-filename={name}"),
                    name.to_owned(),
                    format!("--f={name}"),
                    name.to_owned(),
                    format!("--f={name}"),
                    format!("a\"{name}\"b"),
                    format!("x{name}y"),
                ],
                "{name}"
            );
        }
    }

    #[test]
    fn escaped_and_quoted_text_around_placeholders_is_kept() {
        assert_eq!(
            argv(
                "printf '%s\\0' \\{file} 'it''s' \"\\$x\" \\' '{file}'\\''{file}'",
                "f"
            ),
            ["{file}", "its", "$x", "'", "f'f"]
        );
    }
}
