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

// The path never enters the shell string: `{file}` becomes a quoted read of an environment variable.
pub fn shell_script(command: &str) -> String {
    let reference = format!("\"${FILE_ENV}\"");
    command
        .replace("\"{file}\"", "{file}")
        .replace("'{file}'", "{file}")
        .replace("{file}", &reference)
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
    fn file_placeholders_become_one_quoted_variable() {
        assert_eq!(
            shell_script("black -q --stdin-filename {file} -"),
            "black -q --stdin-filename \"$MOOD_CODE_FILE\" -"
        );
        assert_eq!(shell_script("fmt \"{file}\""), "fmt \"$MOOD_CODE_FILE\"");
        assert_eq!(shell_script("fmt '{file}'"), "fmt \"$MOOD_CODE_FILE\"");
        assert_eq!(shell_script("cat"), "cat");
    }
}
