use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use ignore::WalkBuilder;
use serde::Serialize;
use serde_json::Value;
use tauri::{AppHandle, State};
use tokio::sync::Notify;

use crate::app::store::data_dir;
use crate::error::{AppError, AppResult, blocking};
use crate::lsp::resolve::find_node;
use crate::system::process::{in_own_group, kill_group};
use crate::workspace::fs::{is_hidden, normalize};
use crate::workspace::pattern::utf16_len;

// A first `cargo check` builds every dependency.
const TIMEOUT: Duration = Duration::from_mins(15);
const MAX_CONFIGS: usize = 60;
const MAX_PROBLEMS: usize = 50_000;

// Lines count from 1, columns are UTF-16 code units from 0.
#[derive(Debug, Clone, Serialize, PartialEq, Eq, Hash)]
#[serde(rename_all = "camelCase")]
pub struct CheckProblem {
    path: String,
    line: usize,
    column: usize,
    length: usize,
    severity: &'static str,
    message: String,
    code: Option<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CheckRun {
    // `tsc` or `cargo check`, and where it ran.
    tool: &'static str,
    folder: String,
    // Why it told nothing.
    failure: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectCheck {
    problems: Vec<CheckProblem>,
    runs: Vec<CheckRun>,
    is_cut: bool,
}

#[derive(Debug, PartialEq, Eq)]
enum Plan {
    TypeScript { config: PathBuf, compiler: PathBuf },
    Cargo { folder: PathBuf },
}

fn compiler_for(root: &Path, folder: &Path) -> Option<PathBuf> {
    folder
        .ancestors()
        .take_while(|dir| dir.starts_with(root))
        .map(|dir| dir.join("node_modules/typescript/bin/tsc"))
        .find(|path| path.is_file())
}

// A `tsconfig.json` often only names the configs that do the work, such as `tsconfig.app.json` beside it.
// Read as text, since a config may have comments and trailing commas.
fn referenced(config: &Path) -> Vec<PathBuf> {
    let Some(folder) = config.parent() else {
        return Vec::new();
    };
    let text = std::fs::read_to_string(config).unwrap_or_default();
    let Some((_, rest)) = text.split_once("\"references\"") else {
        return Vec::new();
    };
    let list = rest.split(']').next().unwrap_or_default();
    list.split("\"path\"")
        .skip(1)
        .filter_map(|item| item.split('"').nth(1))
        .map(|path| folder.join(path.trim_start_matches("./")))
        .filter(|path| {
            path.is_file() && path.file_name().is_some_and(|name| name != "tsconfig.json")
        })
        .collect()
}

fn plans(root: &Path) -> Vec<Plan> {
    let mut configs = Vec::new();
    let mut crates: Vec<PathBuf> = Vec::new();
    let found = WalkBuilder::new(root)
        .hidden(false)
        .require_git(false)
        .filter_entry(|entry| !is_hidden(entry.file_name()) && entry.file_name() != "node_modules")
        .sort_by_file_path(Ord::cmp)
        .build()
        .filter_map(Result::ok);
    for entry in found {
        let Some(folder) = entry.path().parent() else {
            continue;
        };
        if entry.file_name() == "tsconfig.json" && configs.len() < MAX_CONFIGS {
            if let Some(compiler) = compiler_for(root, folder) {
                let own = std::iter::once(entry.path().to_path_buf());
                for config in own.chain(referenced(entry.path())) {
                    configs.push(Plan::TypeScript {
                        config,
                        compiler: compiler.clone(),
                    });
                }
            }
        } else if entry.file_name() == "Cargo.toml" {
            crates.push(folder.to_path_buf());
        }
    }
    // A crate inside another's folder is checked with it.
    let tops = crates
        .iter()
        .filter(|folder| {
            !crates
                .iter()
                .any(|other| other != *folder && folder.starts_with(other))
        })
        .cloned()
        .map(|folder| Plan::Cargo { folder });
    configs.extend(tops.collect::<Vec<_>>());
    configs
}

fn absolute(folder: &Path, path: &str) -> String {
    normalize(&folder.join(path)).to_string_lossy().into_owned()
}

// `src/a.ts(12,5): error TS2304: Cannot find name 'x'.`, with further lines of the message indented below it.
fn parse_tsc(output: &str, folder: &Path) -> Vec<CheckProblem> {
    let mut problems: Vec<CheckProblem> = Vec::new();
    for line in output.lines() {
        if let Some(problem) = parse_tsc_line(line, folder) {
            problems.push(problem);
        } else if line.starts_with("  ")
            && let Some(last) = problems.last_mut()
        {
            last.message.push('\n');
            last.message.push_str(line);
        }
    }
    problems
}

fn parse_tsc_line(line: &str, folder: &Path) -> Option<CheckProblem> {
    let (place, rest) = line.split_once("): ")?;
    let (path, at) = place.rsplit_once('(')?;
    let (row, column) = at.split_once(',')?;
    let (severity, rest) = rest.split_once(' ')?;
    let (code, message) = rest.split_once(": ")?;
    Some(CheckProblem {
        path: absolute(folder, path),
        line: row.parse().ok()?,
        column: column.parse::<usize>().ok()?.saturating_sub(1),
        length: 0,
        severity: match severity {
            "error" => "error",
            "warning" => "warning",
            _ => return None,
        },
        message: message.to_owned(),
        code: Some(format!("ts {}", code.trim_start_matches("TS"))),
    })
}

fn parse_cargo(output: &str, folder: &Path) -> Vec<CheckProblem> {
    output
        .lines()
        .filter_map(|line| serde_json::from_str::<Value>(line).ok())
        .filter(|entry| entry["reason"] == "compiler-message")
        .filter_map(|entry| {
            let message = &entry["message"];
            let span = message["spans"]
                .as_array()?
                .iter()
                .find(|span| span["is_primary"] == true)?;
            let number = |name: &str| {
                span[name]
                    .as_u64()
                    .and_then(|value| usize::try_from(value).ok())
            };
            let (line, start) = (number("line_start")?, number("column_start")?);
            // Columns count characters here.
            let text = span["text"][0]["text"].as_str().unwrap_or_default();
            let units = |column: usize| {
                let lead: String = text.chars().take(column.saturating_sub(1)).collect();
                utf16_len(&lead)
            };
            let is_one_line = number("line_end") == Some(line);
            let end = number("column_end").filter(|_| is_one_line);
            Some(CheckProblem {
                path: absolute(folder, span["file_name"].as_str()?),
                line,
                column: units(start),
                length: end.map_or(0, |end| units(end).saturating_sub(units(start))),
                severity: match message["level"].as_str()? {
                    "error" => "error",
                    "warning" => "warning",
                    _ => return None,
                },
                message: match (message["message"].as_str()?, span["label"].as_str()) {
                    (said, Some(label)) if !said.contains(label) => format!("{said}: {label}"),
                    (said, _) => said.to_owned(),
                },
                code: message["code"]["code"].as_str().map(str::to_owned),
            })
        })
        .collect()
}

fn last_line(output: &[u8]) -> String {
    String::from_utf8_lossy(output)
        .lines()
        .rfind(|line| !line.trim().is_empty())
        .unwrap_or_default()
        .to_owned()
}

async fn output_of(
    program: &Path,
    args: &[String],
    folder: &Path,
    stop: &Notify,
) -> AppResult<std::process::Output> {
    let mut command = tokio::process::Command::new(program);
    command
        .args(args)
        .current_dir(folder)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    in_own_group(&mut command);
    let child = command.spawn()?;
    let pid = child.id();
    tokio::select! {
        output = child.wait_with_output() => Ok(output?),
        () = stop.notified() => {
            kill_group(pid);
            Err(AppError::msg("Stopped."))
        }
        () = tokio::time::sleep(TIMEOUT) => {
            kill_group(pid);
            Err(AppError::msg("It took too long and was stopped."))
        }
    }
}

async fn run(
    plan: &Plan,
    node: Option<&Path>,
    cache: &Path,
    stop: &Notify,
) -> (CheckRun, Vec<CheckProblem>) {
    let (tool, folder) = match plan {
        Plan::TypeScript { config, .. } => ("tsc", config.parent().unwrap_or(config)),
        Plan::Cargo { folder } => ("cargo check", folder.as_path()),
    };
    let result = match (plan, node) {
        (Plan::TypeScript { .. }, None) => Err(AppError::msg("Node.js was not found.")),
        (Plan::TypeScript { config, compiler }, Some(node)) => {
            let args = [
                compiler.to_string_lossy().into_owned(),
                "--noEmit".into(),
                "--pretty".into(),
                "false".into(),
                // Without a file of its own, an incremental project would get one written beside its code.
                "--incremental".into(),
                "--tsBuildInfoFile".into(),
                cache.to_string_lossy().into_owned(),
                "-p".into(),
                config.to_string_lossy().into_owned(),
            ];
            output_of(node, &args, folder, stop).await
        }
        (Plan::Cargo { .. }, _) => {
            let args = ["check", "--workspace", "--message-format=json"].map(str::to_owned);
            output_of(Path::new("cargo"), &args, folder, stop).await
        }
    };
    let _ = std::fs::remove_file(cache);
    let (problems, failure) = match result {
        Err(error) => (Vec::new(), Some(error.to_string())),
        Ok(output) => {
            let text = String::from_utf8_lossy(&output.stdout);
            let problems = match plan {
                Plan::TypeScript { .. } => parse_tsc(&text, folder),
                Plan::Cargo { .. } => parse_cargo(&text, folder),
            };
            let is_silent = !output.status.success() && problems.is_empty();
            let failure = is_silent.then(|| {
                let said = last_line(&output.stderr);
                if said.is_empty() {
                    last_line(&output.stdout)
                } else {
                    said
                }
            });
            (problems, failure)
        }
    };
    let folder = folder.to_string_lossy().into_owned();
    (
        CheckRun {
            tool,
            folder,
            failure,
        },
        problems,
    )
}

#[derive(Default)]
pub struct Checks(Mutex<HashMap<String, Arc<Notify>>>);

impl Checks {
    fn swap(&self, root: &str, next: Option<Arc<Notify>>) -> AppResult<()> {
        let mut running = self
            .0
            .lock()
            .map_err(|_| AppError::msg("The check is unavailable."))?;
        let before = match next {
            Some(next) => running.insert(root.to_owned(), next),
            None => running.remove(root),
        };
        if let Some(before) = before {
            before.notify_one();
        }
        Ok(())
    }
}

// The project's own TypeScript and cargo over all of it, since language servers mostly look at open files.
#[tauri::command]
pub async fn project_check(
    app: AppHandle,
    state: State<'_, Checks>,
    root: String,
) -> AppResult<ProjectCheck> {
    let stop = Arc::new(Notify::new());
    state.swap(&root, Some(Arc::clone(&stop)))?;
    let dir = data_dir(&app)?.join("checks");
    let result = check(PathBuf::from(&root), dir, &stop).await;
    if let Ok(mut running) = state.0.lock()
        && running
            .get(&root)
            .is_some_and(|now| Arc::ptr_eq(now, &stop))
    {
        running.remove(&root);
    }
    result
}

async fn check(root: PathBuf, dir: PathBuf, stop: &Notify) -> AppResult<ProjectCheck> {
    let (plans, dir, node) = blocking(move || {
        std::fs::create_dir_all(&dir)?;
        Ok((plans(&root), dir, find_node()))
    })
    .await?;
    let mut done = ProjectCheck::default();
    for (index, plan) in plans.iter().enumerate() {
        let cache = dir.join(format!("{}-{index}.tsbuildinfo", std::process::id()));
        let (run, problems) = run(plan, node.as_deref(), &cache, stop).await;
        let is_stopped = run.failure.as_deref() == Some("Stopped.");
        done.problems.extend(problems);
        done.runs.push(run);
        if is_stopped {
            return Err(AppError::msg("Stopped."));
        }
    }
    // Two configs often share files.
    let mut seen = std::collections::HashSet::new();
    done.problems.retain(|problem| seen.insert(problem.clone()));
    done.is_cut = done.problems.len() > MAX_PROBLEMS;
    done.problems.truncate(MAX_PROBLEMS);
    Ok(done)
}

#[tauri::command]
pub async fn project_check_stop(state: State<'_, Checks>, root: String) -> AppResult<()> {
    state.swap(&root, None)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tsc_lines() {
        let output = "src/a (1).ts(12,5): error TS2322: Type 'A' is not assignable to type 'B'.\n  Property 'x' is missing.\nerror TS5058: The path does not exist.\n../q/b.ts(1,1): warning TS1: Odd: very.\n\nFound 2 errors.\n";
        let found = parse_tsc(output, Path::new("/p"));
        assert_eq!(
            found
                .iter()
                .map(|one| (one.path.as_str(), one.line, one.column, one.severity))
                .collect::<Vec<_>>(),
            [
                ("/p/src/a (1).ts", 12, 4, "error"),
                ("/q/b.ts", 1, 0, "warning")
            ]
        );
        assert_eq!(
            found[0].message,
            "Type 'A' is not assignable to type 'B'.\n  Property 'x' is missing."
        );
        assert_eq!(found[0].code.as_deref(), Some("ts 2322"));
        assert_eq!(found[1].message, "Odd: very.");
    }

    #[test]
    fn cargo_messages() {
        let output = r#"{"reason":"compiler-artifact","target":{}}
{"reason":"compiler-message","message":{"level":"warning","message":"unused variable: `b`","code":{"code":"unused_variables"},"spans":[{"file_name":"src/main.rs","is_primary":true,"label":"help: prefix it","line_start":2,"line_end":2,"column_start":16,"column_end":17,"text":[{"text":"    /*😀*/ let b = 1;"}]}]}}
{"reason":"compiler-message","message":{"level":"error","message":"aborting due to 1 previous error","code":null,"spans":[]}}
"#;
        let found = parse_cargo(output, Path::new("/p"));
        assert_eq!(
            found,
            [CheckProblem {
                path: "/p/src/main.rs".into(),
                line: 2,
                column: 16,
                length: 1,
                severity: "warning",
                message: "unused variable: `b`: help: prefix it".into(),
                code: Some("unused_variables".into())
            }]
        );
    }

    #[test]
    fn plans_use_the_nearest_compiler_and_the_topmost_crate() {
        let root = std::env::temp_dir().join(format!("mood-check-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        for file in [
            "node_modules/typescript/bin/tsc",
            "node_modules/pkg/tsconfig.json",
            "tsconfig.json",
            "apps/a/tsconfig.json",
            "apps/a/node_modules/typescript/bin/tsc",
            "server/Cargo.toml",
            "server/crates/b/Cargo.toml",
        ] {
            let path = root.join(file);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, "").unwrap();
        }
        std::fs::write(
            root.join("tsconfig.json"),
            "{ // the app\n \"files\": [], \"references\": [{ \"path\": \"./tsconfig.app.json\" }, { \"path\": \"apps/a\" },] }",
        )
        .unwrap();
        std::fs::write(root.join("tsconfig.app.json"), "{}").unwrap();
        assert_eq!(
            plans(&root),
            [
                Plan::TypeScript {
                    config: root.join("apps/a/tsconfig.json"),
                    compiler: root.join("apps/a/node_modules/typescript/bin/tsc")
                },
                Plan::TypeScript {
                    config: root.join("tsconfig.json"),
                    compiler: root.join("node_modules/typescript/bin/tsc")
                },
                Plan::TypeScript {
                    config: root.join("tsconfig.app.json"),
                    compiler: root.join("node_modules/typescript/bin/tsc")
                },
                Plan::Cargo {
                    folder: root.join("server")
                }
            ]
        );
        let _ = std::fs::remove_dir_all(&root);
    }
}
