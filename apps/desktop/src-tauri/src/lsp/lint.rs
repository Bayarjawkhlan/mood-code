use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::AppHandle;

use crate::error::{AppError, AppResult};
use crate::plugins::catalog;
use crate::plugins::probe::{Found, Locator};
use crate::system::process::{in_own_group, kill_group};

// golangci-lint type-checks the whole package, which takes a while on a cold cache.
const LINT_TIMEOUT: Duration = Duration::from_secs(90);

// Linters with no language server, run on save; each maps its JSON report to diagnostics.
pub const LINTERS: &[&str] = &[
    "golangci-lint",
    "ktlint",
    "swiftlint",
    "phpstan",
    "hadolint",
    "tflint",
    "credo",
];

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LintDiagnostic {
    // 1-based, as the linters report them.
    line: u32,
    column: Option<u32>,
    severity: &'static str,
    message: String,
    code: Option<String>,
}

fn args(tool: &str, root: &Path, file: &Path) -> Vec<String> {
    let file_arg = file.to_string_lossy().into_owned();
    match tool {
        "golangci-lint" => {
            let dir = file.parent().unwrap_or(root);
            let relative = dir.strip_prefix(root).unwrap_or(dir);
            let package = format!("./{}", relative.to_string_lossy())
                .trim_end_matches('/')
                .to_string();
            vec![
                "run".into(),
                "--output.json.path=stdout".into(),
                "--output.text.path=".into(),
                "--show-stats=false".into(),
                if package == "." { "./".into() } else { package },
            ]
        }
        "ktlint" => vec!["--reporter=json".into(), file_arg],
        "swiftlint" => vec![
            "lint".into(),
            "--reporter".into(),
            "json".into(),
            "--quiet".into(),
            file_arg,
        ],
        "phpstan" => vec![
            "analyse".into(),
            "--error-format=json".into(),
            "--no-progress".into(),
            "--no-interaction".into(),
            file_arg,
        ],
        "hadolint" => vec![
            "--format".into(),
            "json".into(),
            "--no-fail".into(),
            file_arg,
        ],
        // tflint lints a whole module, so it runs in the file's folder and keeps that file's issues.
        "tflint" => vec![
            "--format=json".into(),
            "--force".into(),
            "--no-color".into(),
        ],
        // Credo is the project's own dependency, run through its `mix`.
        "credo" => vec![
            "credo".into(),
            "--format".into(),
            "json".into(),
            "--mute-exit-status".into(),
            file.strip_prefix(root)
                .map_or(file_arg, |relative| relative.to_string_lossy().into_owned()),
        ],
        _ => Vec::new(),
    }
}

// The folder a linter runs in and resolves its reported file names against.
fn working_dir<'a>(tool: &str, root: &'a Path, file: &'a Path) -> &'a Path {
    match tool {
        "tflint" => file.parent().unwrap_or(root),
        _ => root,
    }
}

fn same_file(reported: &str, root: &Path, file: &Path) -> bool {
    let reported = Path::new(reported);
    let absolute = if reported.is_absolute() {
        reported.to_path_buf()
    } else {
        root.join(reported)
    };
    if absolute == file {
        return true;
    }
    matches!((absolute.canonicalize(), file.canonicalize()), (Ok(a), Ok(b)) if a == b)
}

fn number(value: &Value) -> Option<u32> {
    value
        .as_u64()
        .and_then(|value| u32::try_from(value).ok())
        .filter(|value| *value > 0)
}

fn severity(text: &str) -> &'static str {
    match text.to_ascii_lowercase().as_str() {
        "error" => "error",
        "info" | "information" => "info",
        _ => "warning",
    }
}

#[derive(Deserialize)]
struct GolangciReport {
    #[serde(rename = "Issues", default)]
    issues: Option<Vec<GolangciIssue>>,
}

#[derive(Deserialize)]
struct GolangciIssue {
    #[serde(rename = "FromLinter", default)]
    linter: String,
    #[serde(rename = "Text", default)]
    text: String,
    #[serde(rename = "Severity", default)]
    severity: String,
    #[serde(rename = "Pos")]
    pos: GolangciPos,
}

#[derive(Deserialize)]
struct GolangciPos {
    #[serde(rename = "Filename", default)]
    filename: String,
    #[serde(rename = "Line", default)]
    line: u32,
    #[serde(rename = "Column", default)]
    column: u32,
}

pub fn parse(tool: &str, output: &str, root: &Path, file: &Path) -> AppResult<Vec<LintDiagnostic>> {
    // `mix` may print compiler lines before Credo's report, which opens on a line of its own.
    let start = if tool == "credo" {
        output
            .match_indices('{')
            .find(|(at, _)| *at == 0 || output[..*at].ends_with('\n'))
            .map_or(output.len(), |(at, _)| at)
    } else {
        output.find(['{', '[']).unwrap_or(output.len())
    };
    let json = output[start..].trim();
    if json.is_empty() {
        return Ok(Vec::new());
    }
    let mut found = Vec::new();
    match tool {
        "golangci-lint" => {
            let report: GolangciReport = serde_json::from_str(json.lines().next().unwrap_or(json))?;
            for issue in report.issues.unwrap_or_default() {
                if issue.pos.line == 0 || !same_file(&issue.pos.filename, root, file) {
                    continue;
                }
                found.push(LintDiagnostic {
                    line: issue.pos.line,
                    column: (issue.pos.column > 0).then_some(issue.pos.column),
                    severity: severity(&issue.severity),
                    message: issue.text,
                    code: (!issue.linter.is_empty()).then_some(issue.linter),
                });
            }
        }
        "ktlint" => {
            let report: Value = serde_json::from_str(json)?;
            for entry in report.as_array().into_iter().flatten() {
                let reported = entry["file"].as_str().unwrap_or_default();
                if !same_file(reported, root, file) {
                    continue;
                }
                for error in entry["errors"].as_array().into_iter().flatten() {
                    let Some(line) = number(&error["line"]) else {
                        continue;
                    };
                    found.push(LintDiagnostic {
                        line,
                        column: number(&error["column"]),
                        severity: "warning",
                        message: error["message"].as_str().unwrap_or_default().to_string(),
                        code: error["rule"].as_str().map(String::from),
                    });
                }
            }
        }
        "swiftlint" => {
            let report: Value = serde_json::from_str(json)?;
            for entry in report.as_array().into_iter().flatten() {
                let Some(line) = number(&entry["line"]) else {
                    continue;
                };
                found.push(LintDiagnostic {
                    line,
                    column: number(&entry["character"]),
                    severity: severity(entry["severity"].as_str().unwrap_or_default()),
                    message: entry["reason"].as_str().unwrap_or_default().to_string(),
                    code: entry["rule_id"].as_str().map(String::from),
                });
            }
        }
        "phpstan" => {
            let report: Value = serde_json::from_str(json)?;
            for (reported, entry) in report["files"].as_object().into_iter().flatten() {
                if !same_file(reported, root, file) {
                    continue;
                }
                for message in entry["messages"].as_array().into_iter().flatten() {
                    let Some(line) = number(&message["line"]) else {
                        continue;
                    };
                    found.push(LintDiagnostic {
                        line,
                        column: None,
                        severity: "error",
                        message: message["message"].as_str().unwrap_or_default().to_string(),
                        code: message["identifier"].as_str().map(String::from),
                    });
                }
            }
        }
        "hadolint" => {
            let report: Value = serde_json::from_str(json)?;
            for entry in report.as_array().into_iter().flatten() {
                let Some(line) = number(&entry["line"]) else {
                    continue;
                };
                let level = entry["level"].as_str().unwrap_or_default();
                found.push(LintDiagnostic {
                    line,
                    column: number(&entry["column"]),
                    severity: if level == "style" {
                        "info"
                    } else {
                        severity(level)
                    },
                    message: entry["message"].as_str().unwrap_or_default().to_string(),
                    code: entry["code"].as_str().map(String::from),
                });
            }
        }
        "tflint" => {
            let report: Value = serde_json::from_str(json)?;
            for issue in report["issues"].as_array().into_iter().flatten() {
                let range = &issue["range"];
                let reported = range["filename"].as_str().unwrap_or_default();
                let Some(line) = number(&range["start"]["line"]) else {
                    continue;
                };
                if !same_file(reported, root, file) {
                    continue;
                }
                found.push(LintDiagnostic {
                    line,
                    column: number(&range["start"]["column"]),
                    severity: severity(issue["rule"]["severity"].as_str().unwrap_or_default()),
                    message: issue["message"].as_str().unwrap_or_default().to_string(),
                    code: issue["rule"]["name"].as_str().map(String::from),
                });
            }
        }
        "credo" => {
            let report: Value = serde_json::from_str(json)?;
            for issue in report["issues"].as_array().into_iter().flatten() {
                let reported = issue["filename"].as_str().unwrap_or_default();
                let Some(line) = number(&issue["line_no"]) else {
                    continue;
                };
                if !same_file(reported, root, file) {
                    continue;
                }
                let check = issue["check"].as_str().unwrap_or_default();
                found.push(LintDiagnostic {
                    line,
                    column: number(&issue["column"]),
                    severity: if issue["category"] == "warning" {
                        "warning"
                    } else {
                        "info"
                    },
                    message: issue["message"].as_str().unwrap_or_default().to_string(),
                    code: (!check.is_empty())
                        .then(|| check.trim_start_matches("Credo.Check.").to_string()),
                });
            }
        }
        _ => {}
    }
    Ok(found)
}

async fn run(program: &Path, args: &[String], root: &Path) -> AppResult<String> {
    let mut command = tokio::process::Command::new(program);
    command
        .args(args)
        .current_dir(root)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    in_own_group(&mut command);
    let child = command
        .spawn()
        .map_err(|error| AppError::msg(format!("Could not run {}: {error}", program.display())))?;
    let pid = child.id();
    match tokio::time::timeout(LINT_TIMEOUT, child.wait_with_output()).await {
        Ok(output) => Ok(String::from_utf8_lossy(&output?.stdout).into_owned()),
        Err(_) => {
            kill_group(pid);
            Err(AppError::msg("The linter took too long and was stopped."))
        }
    }
}

// `server` is `plugin/tool`, for example `go/golangci-lint`.
#[tauri::command]
pub async fn lint_file(
    app: AppHandle,
    root: String,
    file: String,
    server: String,
) -> AppResult<Vec<LintDiagnostic>> {
    let (plugin_id, tool_id) = server
        .split_once('/')
        .ok_or_else(|| AppError::msg(format!("Unknown linter {server}.")))?;
    let plugin = catalog::plugin(plugin_id)
        .ok_or_else(|| AppError::msg(format!("Unknown plugin {plugin_id}.")))?;
    let tool = plugin
        .tool(tool_id)
        .filter(|tool| LINTERS.contains(&tool.id))
        .ok_or_else(|| {
            AppError::msg(format!("{tool_id} is not a linter Mood Code runs on save."))
        })?;
    let locator = Locator::new(crate::plugins::plugins_dir(&app)?);
    let program = match locator.locate(plugin, tool) {
        Found::Managed { path, .. } | Found::System { path, .. } => PathBuf::from(path),
        Found::Bundled | Found::Missing => {
            return Err(AppError::msg(format!("{} is not installed.", tool.name)));
        }
    };
    let (root, file) = (PathBuf::from(root), PathBuf::from(file));
    let dir = working_dir(tool.id, &root, &file);
    let output = run(&program, &args(tool.id, &root, &file), dir).await?;
    parse(tool.id, &output, dir, &file)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn paths() -> (PathBuf, PathBuf) {
        (PathBuf::from("/p"), PathBuf::from("/p/cmd/main.go"))
    }

    #[test]
    fn golangci_issues_of_other_files_are_dropped() {
        let (root, file) = paths();
        let output = r#"{"Issues":[{"FromLinter":"errcheck","Text":"unchecked","Severity":"","Pos":{"Filename":"cmd/main.go","Line":4,"Column":2}},{"FromLinter":"unused","Text":"x","Pos":{"Filename":"other.go","Line":1,"Column":1}}],"Report":{}}"#;
        let found = parse("golangci-lint", output, &root, &file).unwrap();
        assert_eq!(
            found,
            vec![LintDiagnostic {
                line: 4,
                column: Some(2),
                severity: "warning",
                message: "unchecked".into(),
                code: Some("errcheck".into()),
            }]
        );
        assert!(
            parse("golangci-lint", r#"{"Issues":null}"#, &root, &file)
                .unwrap()
                .is_empty()
        );
    }

    #[test]
    fn ktlint_swiftlint_and_phpstan_reports_map_to_lines() {
        let root = PathBuf::from("/p");
        let kt = PathBuf::from("/p/A.kt");
        let ktlint = r#"[{"file":"/p/A.kt","errors":[{"line":3,"column":1,"message":"Missing newline","rule":"standard:final-newline"}]}]"#;
        let found = parse("ktlint", ktlint, &root, &kt).unwrap();
        assert_eq!(found[0].code.as_deref(), Some("standard:final-newline"));
        assert_eq!((found[0].line, found[0].column), (3, Some(1)));

        let swift = PathBuf::from("/p/A.swift");
        let swiftlint = r#"[{"file":"/p/A.swift","line":7,"character":null,"severity":"Error","reason":"Force cast","rule_id":"force_cast"}]"#;
        let found = parse("swiftlint", swiftlint, &root, &swift).unwrap();
        assert_eq!((found[0].severity, found[0].column), ("error", None));

        let php = PathBuf::from("/p/a.php");
        let phpstan = r#"Note: Using configuration file.
{"totals":{"errors":0,"file_errors":1},"files":{"/p/a.php":{"errors":1,"messages":[{"message":"Undefined variable $x","line":5,"identifier":"variable.undefined"}]}},"errors":[]}"#;
        let found = parse("phpstan", phpstan, &root, &php).unwrap();
        assert_eq!(found[0].message, "Undefined variable $x");
        assert_eq!(found[0].line, 5);
    }

    #[test]
    fn hadolint_tflint_and_credo_reports_map_to_lines() {
        let docker = PathBuf::from("/p/Dockerfile");
        let hadolint = r#"[{"code":"DL3006","column":1,"file":"/p/Dockerfile","level":"warning","line":1,"message":"Always tag the version of an image explicitly"},{"code":"DL3059","column":1,"file":"/p/Dockerfile","level":"style","line":4,"message":"Multiple consecutive RUN instructions"}]"#;
        let found = parse("hadolint", hadolint, Path::new("/p"), &docker).unwrap();
        assert_eq!(found[0].code.as_deref(), Some("DL3006"));
        assert_eq!((found[1].line, found[1].severity), (4, "info"));

        let dir = PathBuf::from("/p/infra");
        let tf = dir.join("main.tf");
        assert_eq!(working_dir("tflint", Path::new("/p"), &tf), dir);
        let tflint = r#"{"issues":[{"rule":{"name":"terraform_unused_declarations","severity":"warning"},"message":"variable \"x\" is declared but not used","range":{"filename":"main.tf","start":{"line":4,"column":1}}},{"rule":{"name":"terraform_typed_variables","severity":"warning"},"message":"other","range":{"filename":"vars.tf","start":{"line":1,"column":1}}}],"errors":[]}"#;
        let found = parse("tflint", tflint, &dir, &tf).unwrap();
        assert_eq!(found.len(), 1);
        assert_eq!(
            found[0].code.as_deref(),
            Some("terraform_unused_declarations")
        );
        assert_eq!((found[0].line, found[0].column), (4, Some(1)));

        let ex = PathBuf::from("/p/lib/app.ex");
        let credo = "Compiling 1 file (.ex)\n{\n  \"issues\": [{\"category\": \"readability\", \"check\": \"Credo.Check.Readability.ModuleDoc\", \"column\": 11, \"filename\": \"lib/app.ex\", \"line_no\": 1, \"message\": \"Modules should have a @moduledoc tag.\", \"priority\": 1}, {\"category\": \"warning\", \"check\": \"Credo.Check.Warning.IoInspect\", \"column\": 5, \"filename\": \"lib/app.ex\", \"line_no\": 3, \"message\": \"There should be no calls to `IO.inspect/1`.\", \"priority\": 12}]\n}\n";
        let found = parse("credo", credo, Path::new("/p"), &ex).unwrap();
        assert_eq!(found[0].code.as_deref(), Some("Readability.ModuleDoc"));
        assert_eq!(found[0].severity, "info");
        assert_eq!((found[1].line, found[1].severity), (3, "warning"));
        assert!(
            parse(
                "credo",
                "** (Mix) The task \"credo\" could not be found",
                Path::new("/p"),
                &ex
            )
            .unwrap()
            .is_empty()
        );
    }

    #[test]
    fn golangci_lints_the_files_package() {
        let (root, file) = paths();
        assert_eq!(
            args("golangci-lint", &root, &file)
                .last()
                .map(String::as_str),
            Some("./cmd")
        );
        let top = PathBuf::from("/p/main.go");
        assert_eq!(
            args("golangci-lint", &root, &top)
                .last()
                .map(String::as_str),
            Some("./")
        );
    }

    #[test]
    fn every_linter_is_in_the_catalog() {
        for id in LINTERS {
            assert!(
                catalog::CATALOG
                    .iter()
                    .any(|plugin| plugin.tool(id).is_some()),
                "{id}"
            );
        }
    }
}
