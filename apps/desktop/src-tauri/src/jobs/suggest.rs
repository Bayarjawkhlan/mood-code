use std::path::Path;

use serde::Serialize;
use serde_json::Value;

use crate::error::{AppResult, blocking};

#[derive(Serialize, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CheckSuggestion {
    command: String,
    from: String,
}

const WHOLE: [&str; 5] = ["check", "ci", "verify", "validate", "test:ci"];
const TYPES: [&str; 4] = ["check-types", "typecheck", "type-check", "types"];
const NPM_PLACEHOLDER: &str = "no test specified";

fn read(folder: &Path, name: &str) -> Option<String> {
    crate::system::guarded::read_to_string(folder.join(name)).ok()
}

// A package in a monorepo has its lockfile further up, but never outside the repository.
fn package_manager(folder: &Path, package: &Value) -> &'static str {
    let named = package["packageManager"].as_str().unwrap_or_default();
    for manager in ["pnpm", "yarn", "bun", "npm"] {
        if named.starts_with(&format!("{manager}@")) {
            return manager;
        }
    }
    for dir in folder.ancestors() {
        for (lockfile, manager) in [
            ("pnpm-lock.yaml", "pnpm"),
            ("yarn.lock", "yarn"),
            ("bun.lock", "bun"),
            ("bun.lockb", "bun"),
            ("package-lock.json", "npm"),
        ] {
            if dir.join(lockfile).is_file() {
                return manager;
            }
        }
        if dir.join(".git").exists() {
            break;
        }
    }
    "npm"
}

fn from_package(folder: &Path) -> Vec<String> {
    let Some(package) =
        read(folder, "package.json").and_then(|text| serde_json::from_str::<Value>(&text).ok())
    else {
        return Vec::new();
    };
    let manager = package_manager(folder, &package);
    let has = |name: &&str| {
        package["scripts"][*name]
            .as_str()
            .is_some_and(|script| !script.trim().is_empty() && !script.contains(NPM_PLACEHOLDER))
    };
    let run = |name: &str| match manager {
        "pnpm" | "yarn" => format!("{manager} {name}"),
        manager => format!("{manager} run {name}"),
    };
    let mut commands: Vec<String> = WHOLE
        .iter()
        .filter(|name| has(name))
        .map(|name| run(name))
        .collect();
    let steps: Vec<String> = TYPES
        .iter()
        .find(|name| has(name))
        .into_iter()
        .chain(["lint", "test"].iter().filter(|name| has(name)))
        .map(|name| run(name))
        .collect();
    if !steps.is_empty() {
        commands.push(steps.join(" && "));
    }
    if has(&"test") {
        commands.push(run("test"));
    }
    commands
}

fn has_target(text: &str, name: &str) -> bool {
    text.lines().any(|line| {
        line.strip_prefix(name)
            .is_some_and(|rest| rest.trim_start().starts_with(':') && !rest.contains(":="))
    })
}

fn from_targets(folder: &Path, files: &[&str], tool: &str) -> Vec<String> {
    let Some(text) = files.iter().find_map(|name| read(folder, name)) else {
        return Vec::new();
    };
    ["check", "ci", "test"]
        .iter()
        .filter(|name| has_target(&text, name))
        .map(|name| format!("{tool} {name}"))
        .collect()
}

fn from_python(folder: &Path) -> Vec<String> {
    let project = read(folder, "pyproject.toml").unwrap_or_default();
    let uses_pytest = project.contains("pytest")
        || folder.join("pytest.ini").is_file()
        || folder.join("conftest.py").is_file();
    if !uses_pytest {
        return Vec::new();
    }
    vec![if folder.join("uv.lock").is_file() {
        "uv run pytest".into()
    } else if folder.join("poetry.lock").is_file() {
        "poetry run pytest".into()
    } else {
        "python3 -m pytest".into()
    }]
}

fn suggest(folder: &Path) -> Vec<CheckSuggestion> {
    let when = |file: &str, commands: &[&str]| -> Vec<String> {
        if folder.join(file).is_file() {
            commands.iter().map(ToString::to_string).collect()
        } else {
            Vec::new()
        }
    };
    let found = [
        ("package.json", from_package(folder)),
        (
            "Makefile",
            from_targets(folder, &["Makefile", "makefile", "GNUmakefile"], "make"),
        ),
        (
            "justfile",
            from_targets(folder, &["justfile", "Justfile", ".justfile"], "just"),
        ),
        (
            "Cargo.toml",
            when(
                "Cargo.toml",
                &["cargo test", "cargo clippy -- -D warnings && cargo test"],
            ),
        ),
        ("go.mod", when("go.mod", &["go vet ./... && go test ./..."])),
        ("pyproject.toml", from_python(folder)),
        ("Package.swift", when("Package.swift", &["swift test"])),
        ("mix.exs", when("mix.exs", &["mix test"])),
        ("gradlew", when("gradlew", &["./gradlew check"])),
    ];
    let mut suggestions: Vec<CheckSuggestion> = Vec::new();
    for (from, commands) in found {
        for command in commands {
            if !suggestions.iter().any(|known| known.command == command) {
                suggestions.push(CheckSuggestion {
                    command,
                    from: from.into(),
                });
            }
        }
    }
    suggestions
}

// Only ideas for the user to pick from; none of them runs before the user confirmed it.
#[tauri::command]
pub async fn job_check_suggest(folder: String) -> AppResult<Vec<CheckSuggestion>> {
    blocking(move || Ok(suggest(Path::new(&folder)))).await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn commands(files: &[(&str, &str)], folder: &str) -> Vec<String> {
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir(dir.path().join(".git")).unwrap();
        for (path, text) in files {
            let path = dir.path().join(path);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, text).unwrap();
        }
        suggest(&dir.path().join(folder))
            .into_iter()
            .map(|suggestion| suggestion.command)
            .collect()
    }

    #[test]
    fn node_scripts_use_the_projects_own_package_manager() {
        let scripts = r#"{"scripts":{"check":"x","lint":"x","typecheck":"x","test":"vitest"}}"#;
        assert_eq!(
            commands(&[("package.json", scripts), ("pnpm-lock.yaml", "")], ""),
            [
                "pnpm check",
                "pnpm typecheck && pnpm lint && pnpm test",
                "pnpm test"
            ]
        );
        let nested = [("app/package.json", scripts), ("yarn.lock", "")];
        assert_eq!(commands(&nested, "app")[0], "yarn check");
        let named = r#"{"packageManager":"bun@1.2.0","scripts":{"test":"bun test"}}"#;
        assert_eq!(commands(&[("package.json", named)], ""), ["bun run test"]);
        let placeholder = r#"{"scripts":{"test":"echo \"Error: no test specified\" && exit 1"}}"#;
        assert!(commands(&[("package.json", placeholder)], "").is_empty());
        assert!(commands(&[("package.json", "{ not json")], "").is_empty());
    }

    #[test]
    fn other_toolchains_are_known_too() {
        let files = [
            ("Makefile", "CC := gcc\ntest: build\n\tx\n"),
            ("Cargo.toml", "[package]\n"),
            ("pyproject.toml", "[tool.pytest.ini_options]\n"),
            ("uv.lock", ""),
        ];
        assert_eq!(
            commands(&files, ""),
            [
                "make test",
                "cargo test",
                "cargo clippy -- -D warnings && cargo test",
                "uv run pytest"
            ]
        );
        assert!(commands(&[("README.md", "")], "").is_empty());
    }
}
