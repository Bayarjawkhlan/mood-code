use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::process::{ExitStatus, Stdio};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Duration;

use ignore::WalkBuilder;
use serde::Serialize;
use serde_json::Value;
use tauri::{AppHandle, State, WebviewWindow};
use tokio::io::{AsyncBufReadExt, AsyncRead, AsyncReadExt, BufReader};
use tokio::sync::Notify;

use crate::app::store::data_dir;
use crate::error::{AppError, AppResult, blocking};
use crate::formatter::prettier::is_committed;
use crate::lsp::resolve::find_node;
use crate::system::process::{in_own_group, kill_group};
use crate::workspace::fs::{is_hidden, normalize};
use crate::workspace::pattern::utf16_len;

// A first `cargo check` builds every dependency.
const TIMEOUT: Duration = Duration::from_mins(15);
const MAX_CONFIGS: usize = 60;
const MAX_PROBLEMS: usize = 50_000;
const MAX_OUTPUT: u64 = 64 * 1024 * 1024;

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

#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Gap {
    NoNode,
    NeedsBuild,
    TooMuchOutput,
    TookTooLong,
    Failed,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CheckRun {
    tool: &'static str,
    folder: String,
    gap: Option<Gap>,
    said: Option<String>,
}

#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum SkipReason {
    TooMany,
    OutsideWorkspace,
    CommittedCompiler,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Skipped {
    reason: SkipReason,
    path: String,
}

impl Skipped {
    fn new(reason: SkipReason, path: &Path) -> Self {
        Self {
            reason,
            path: path.to_string_lossy().into_owned(),
        }
    }
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectCheck {
    problems: Vec<CheckProblem>,
    runs: Vec<CheckRun>,
    skipped: Vec<Skipped>,
    is_cut: bool,
}

#[derive(Debug, PartialEq, Eq)]
enum Plan {
    TypeScript { config: PathBuf, compiler: PathBuf },
    Cargo { folder: PathBuf },
}

#[derive(Debug, Default)]
struct Plans {
    list: Vec<Plan>,
    skipped: Vec<Skipped>,
    // Each with the topmost crate around it, whose workspace may or may not include it.
    nested_crates: Vec<(PathBuf, PathBuf)>,
}

#[derive(Default)]
struct Compilers {
    committed: HashMap<PathBuf, bool>,
}

impl Compilers {
    // The nearest one a package manager installed. Code that came with a clone must not run because of a click.
    fn nearest(&mut self, root: &Path, folder: &Path) -> Option<PathBuf> {
        folder
            .ancestors()
            .take_while(|dir| dir.starts_with(root))
            .map(|dir| (dir, dir.join("node_modules/typescript/bin/tsc")))
            .filter(|(_, path)| path.is_file())
            .find(|(dir, _)| {
                !*self
                    .committed
                    .entry(dir.to_path_buf())
                    .or_insert_with(|| is_committed(dir, "typescript"))
            })
            .map(|(_, path)| path)
    }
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

fn plans(root: &Path) -> Plans {
    let mut configs = Vec::new();
    let mut crates: Vec<PathBuf> = Vec::new();
    let mut skipped = Vec::new();
    let mut compilers = Compilers::default();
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
        if entry.file_name() == "tsconfig.json" {
            let Some(compiler) = compilers.nearest(root, folder) else {
                continue;
            };
            let own = std::iter::once(entry.path().to_path_buf());
            for config in own.chain(referenced(entry.path())) {
                if configs.len() < MAX_CONFIGS {
                    configs.push(Plan::TypeScript {
                        config,
                        compiler: compiler.clone(),
                    });
                } else {
                    skipped.push(Skipped::new(SkipReason::TooMany, &config));
                }
            }
        } else if entry.file_name() == "Cargo.toml" {
            crates.push(folder.to_path_buf());
        }
    }
    let mut committed: Vec<_> = compilers.committed.into_iter().collect();
    committed.sort();
    for (folder, _) in committed
        .into_iter()
        .filter(|(_, is_committed)| *is_committed)
    {
        let package = folder.join("node_modules/typescript");
        skipped.push(Skipped::new(SkipReason::CommittedCompiler, &package));
    }
    let mut nested_crates = Vec::new();
    for folder in &crates {
        let top = crates
            .iter()
            .filter(|other| *other != folder && folder.starts_with(other))
            .min_by_key(|other| other.as_os_str().len());
        match top {
            Some(top) => nested_crates.push((top.clone(), folder.clone())),
            None => configs.push(Plan::Cargo {
                folder: folder.clone(),
            }),
        }
    }
    Plans {
        list: configs,
        skipped,
        nested_crates,
    }
}

fn absolute(folder: &Path, path: &str) -> String {
    normalize(&folder.join(path)).to_string_lossy().into_owned()
}

#[derive(Default)]
struct Reports {
    problems: Vec<CheckProblem>,
    needs_build: bool,
    manifests: HashSet<PathBuf>,
    is_dropping: bool,
}

impl Reports {
    fn add(&mut self, problem: CheckProblem) {
        // One more than is shown, which is how the caller sees that the list is cut.
        if self.problems.len() <= MAX_PROBLEMS {
            self.problems.push(problem);
        }
    }

    // `src/a.ts(12,5): error TS2304: Cannot find name 'x'.`, with further lines of the message indented below it.
    fn take_tsc(&mut self, line: &str, folder: &Path) {
        if line.starts_with("  ") {
            if !self.is_dropping
                && let Some(last) = self.problems.last_mut()
            {
                last.message.push('\n');
                last.message.push_str(line);
            }
            return;
        }
        // "Output file … has not been built from source file …": of the missing build, not of the code.
        self.is_dropping = line.contains("error TS6305:");
        self.needs_build |= self.is_dropping;
        if !self.is_dropping
            && let Some(problem) = parse_tsc_line(line, folder)
        {
            self.add(problem);
        }
    }

    fn take_cargo(&mut self, line: &str, folder: &Path) {
        let Ok(entry) = serde_json::from_str::<Value>(line) else {
            return;
        };
        if let Some(manifest) = entry["manifest_path"].as_str() {
            self.manifests.insert(PathBuf::from(manifest));
        }
        if entry["reason"] == "compiler-message"
            && let Some(problem) = cargo_problem(&entry["message"], folder)
        {
            self.add(problem);
        }
    }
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

fn cargo_problem(message: &Value, folder: &Path) -> Option<CheckProblem> {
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
}

// The first line that names an error, else the last one: a panicking build script ends with a hint about backtraces.
#[derive(Default)]
struct Said {
    error: Option<String>,
    last: Option<String>,
}

impl Said {
    fn take(&mut self, line: &str) {
        if line.trim().is_empty() {
            return;
        }
        if self.error.is_none() && line.starts_with("error") {
            self.error = Some(line.to_owned());
        }
        self.last = Some(line.to_owned());
    }
}

enum End {
    Stopped,
    Gap(Gap),
    Failed(AppError),
}

async fn each_line(
    output: Option<impl AsyncRead + Unpin>,
    limit: u64,
    mut take: impl FnMut(&str),
) -> Result<(), End> {
    let Some(output) = output else {
        return Ok(());
    };
    let mut reader = BufReader::new(output).take(limit);
    let mut line = Vec::new();
    loop {
        line.clear();
        let read = reader.read_until(b'\n', &mut line).await;
        if read.map_err(|error| End::Failed(error.into()))? == 0 {
            break;
        }
        take(String::from_utf8_lossy(&line).trim_end_matches(['\n', '\r']));
    }
    if reader.limit() == 0 {
        return Err(End::Gap(Gap::TooMuchOutput));
    }
    Ok(())
}

#[derive(Default)]
struct Stop {
    asked: Notify,
    // Zero while nothing runs.
    group: AtomicU32,
}

impl Stop {
    fn now(&self) {
        self.asked.notify_one();
        kill_group(Some(self.group.load(Ordering::Relaxed)).filter(|group| *group != 0));
    }
}

async fn follow(
    program: &Path,
    args: &[String],
    folder: &Path,
    stop: &Stop,
    limit: u64,
    take_out: impl FnMut(&str),
    take_err: impl FnMut(&str),
) -> Result<ExitStatus, End> {
    let mut command = tokio::process::Command::new(program);
    command
        .args(args)
        .current_dir(folder)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    in_own_group(&mut command);
    let mut child = command.spawn().map_err(|error| End::Failed(error.into()))?;
    let pid = child.id();
    stop.group.store(pid.unwrap_or(0), Ordering::Relaxed);
    let (out, err) = (child.stdout.take(), child.stderr.take());
    let work = async {
        tokio::try_join!(
            each_line(out, limit, take_out),
            each_line(err, limit, take_err)
        )?;
        child
            .wait()
            .await
            .map_err(|error| End::Failed(error.into()))
    };
    let end = tokio::select! {
        // First, or a check killed by its Stop could pass for one that failed.
        biased;
        () = stop.asked.notified() => Err(End::Stopped),
        end = work => end,
        () = tokio::time::sleep(TIMEOUT) => Err(End::Gap(Gap::TookTooLong)),
    };
    if end.is_err() {
        kill_group(pid);
    }
    stop.group.store(0, Ordering::Relaxed);
    end
}

async fn run(
    plan: &Plan,
    node: Option<&Path>,
    cache: &Path,
    root: &Path,
    stop: &Stop,
) -> Option<(CheckRun, Reports)> {
    let mut reports = Reports::default();
    let (mut out, mut err) = (Said::default(), Said::default());
    let (tool, folder) = match plan {
        Plan::TypeScript { config, .. } => ("tsc", config.parent().unwrap_or(config)),
        Plan::Cargo { folder } => ("cargo check", folder.as_path()),
    };
    let end = match (plan, node) {
        (Plan::TypeScript { .. }, None) => Err(End::Gap(Gap::NoNode)),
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
            let take = |line: &str| {
                reports.take_tsc(line, folder);
                out.take(line);
            };
            let take_err = |line: &str| err.take(line);
            follow(node, &args, folder, stop, MAX_OUTPUT, take, take_err).await
        }
        (Plan::Cargo { .. }, _) => {
            // `take_err` looks for `error:`, which CARGO_TERM_COLOR=always would wrap in color codes.
            let args = [
                "check",
                "--workspace",
                "--message-format=json",
                "--color=never",
            ]
            .map(str::to_owned);
            let cargo = Path::new("cargo");
            let take = |line: &str| reports.take_cargo(line, folder);
            let take_err = |line: &str| err.take(line);
            follow(cargo, &args, folder, stop, MAX_OUTPUT, take, take_err).await
        }
    };
    let _ = std::fs::remove_file(cache);
    // A dependency that does not build stops cargo before the project's own code; tsc looks at every file regardless.
    let is_explained = reports.problems.iter().any(|problem| {
        problem.severity == "error"
            && (matches!(plan, Plan::TypeScript { .. })
                || Path::new(&problem.path).starts_with(root))
    });
    let (gap, said) = match end {
        Err(End::Stopped) => return None,
        Err(End::Gap(gap)) => (Some(gap), None),
        Err(End::Failed(error)) => (Some(Gap::Failed), Some(error.to_string())),
        Ok(_) if reports.needs_build => (Some(Gap::NeedsBuild), None),
        Ok(status) if !status.success() && !is_explained => (
            Some(Gap::Failed),
            err.error.or(out.error).or(err.last).or(out.last),
        ),
        Ok(_) => (None, None),
    };
    let folder = folder.to_string_lossy().into_owned();
    let run = CheckRun {
        tool,
        folder,
        gap,
        said,
    };
    Some((run, reports))
}

#[derive(Default)]
pub struct Checks(Mutex<HashMap<(String, String), Arc<Stop>>>);

impl Checks {
    fn lock(&self) -> MutexGuard<'_, HashMap<(String, String), Arc<Stop>>> {
        self.0
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    fn begin(&self, window: &str, root: &str) -> Arc<Stop> {
        let stop = Arc::new(Stop::default());
        let key = (window.to_owned(), root.to_owned());
        if let Some(before) = self.lock().insert(key, Arc::clone(&stop)) {
            before.now();
        }
        stop
    }

    fn end(&self, window: &str, root: &str, stop: &Arc<Stop>) {
        let key = (window.to_owned(), root.to_owned());
        let mut running = self.lock();
        if running.get(&key).is_some_and(|now| Arc::ptr_eq(now, stop)) {
            running.remove(&key);
        }
    }

    fn stop(&self, window: &str, root: &str) {
        let key = (window.to_owned(), root.to_owned());
        if let Some(stop) = self.lock().remove(&key) {
            stop.now();
        }
    }

    pub fn stop_window(&self, window: &str) {
        self.lock().retain(|(owner, _), stop| {
            if owner == window {
                stop.now();
            }
            owner != window
        });
    }

    // Called when the app exits, when no async task runs any more.
    pub fn kill_all_now(&self) {
        for stop in self.lock().values() {
            stop.now();
        }
    }
}

// The project's own TypeScript and cargo over all of it, since language servers mostly look at open files.
#[tauri::command]
pub async fn project_check(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, Checks>,
    root: String,
) -> AppResult<ProjectCheck> {
    let dir = data_dir(&app)?.join("checks");
    let stop = state.begin(window.label(), &root);
    let result = check(PathBuf::from(&root), dir, &stop).await;
    state.end(window.label(), &root, &stop);
    result
}

static CACHES: AtomicU32 = AtomicU32::new(0);

async fn check(root: PathBuf, dir: PathBuf, stop: &Stop) -> AppResult<ProjectCheck> {
    let folder = root.clone();
    let (plans, dir, node) = blocking(move || {
        std::fs::create_dir_all(&dir)?;
        Ok((plans(&folder), dir, find_node()))
    })
    .await?;
    let mut done = ProjectCheck {
        skipped: plans.skipped,
        ..ProjectCheck::default()
    };
    let mut manifests = HashSet::new();
    for plan in &plans.list {
        let count = CACHES.fetch_add(1, Ordering::Relaxed);
        let cache = dir.join(format!("{}-{count}.tsbuildinfo", std::process::id()));
        let Some((run, reports)) = run(plan, node.as_deref(), &cache, &root, stop).await else {
            return Err(AppError::msg("Stopped."));
        };
        done.problems.extend(reports.problems);
        manifests.extend(reports.manifests);
        done.runs.push(run);
    }
    let nested = plans.nested_crates.into_iter().filter(|(top, _)| {
        let is_top = |run: &CheckRun| run.tool == "cargo check" && Path::new(&run.folder) == top;
        done.runs.iter().any(|run| is_top(run) && run.gap.is_none())
    });
    let nested: Vec<PathBuf> = nested.map(|(_, folder)| folder).collect();
    let outside = blocking(move || Ok(never_checked(nested, &manifests))).await?;
    done.skipped.extend(outside);
    // Two configs often share files.
    let mut seen = HashSet::new();
    done.problems.retain(|problem| seen.insert(problem.clone()));
    done.is_cut = done.problems.len() > MAX_PROBLEMS;
    done.problems.truncate(MAX_PROBLEMS);
    Ok(done)
}

fn never_checked(crates: Vec<PathBuf>, manifests: &HashSet<PathBuf>) -> Vec<Skipped> {
    let real = |path: &Path| path.canonicalize().unwrap_or_else(|_| path.to_path_buf());
    let manifests: HashSet<PathBuf> = manifests.iter().map(|path| real(path)).collect();
    crates
        .into_iter()
        .filter(|folder| !manifests.contains(&real(&folder.join("Cargo.toml"))))
        .map(|folder| Skipped::new(SkipReason::OutsideWorkspace, &folder))
        .collect()
}

#[tauri::command]
pub async fn project_check_stop(
    window: WebviewWindow,
    state: State<'_, Checks>,
    root: String,
) -> AppResult<()> {
    state.stop(window.label(), &root);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tsc(output: &str, folder: &str) -> Reports {
        let mut reports = Reports::default();
        for line in output.lines() {
            reports.take_tsc(line, Path::new(folder));
        }
        reports
    }

    #[test]
    fn tsc_lines() {
        let output = "src/a (1).ts(12,5): error TS2322: Type 'A' is not assignable to type 'B'.\n  Property 'x' is missing.\nerror TS5058: The path does not exist.\n../q/b.ts(1,1): warning TS1: Odd: very.\n\nFound 2 errors.\n";
        let found = tsc(output, "/p").problems;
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
        let mut reports = Reports::default();
        for line in output.lines() {
            reports.take_cargo(line, Path::new("/p"));
        }
        let found = reports.problems;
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
        let found = plans(&root);
        assert_eq!(
            found.nested_crates,
            [(root.join("server"), root.join("server/crates/b"))]
        );
        assert_eq!(
            found.list,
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

    #[test]
    fn a_missing_build_is_no_error_of_the_code() {
        let output = "src/a.ts(1,19): error TS6305: Output file '/p/lib/dist/i.d.ts' has not been built from source file '/p/lib/src/i.ts'.\n  The file is in the program because:\nsrc/a.ts(3,14): error TS2322: No.\n";
        let found = tsc(output, "/p");
        assert!(found.needs_build);
        assert_eq!(found.problems.len(), 1);
        assert_eq!(found.problems[0].message, "No.");
    }

    struct Folder(PathBuf);

    impl Folder {
        fn new(files: &[(&str, &str)]) -> Self {
            let root = std::env::temp_dir()
                .canonicalize()
                .unwrap()
                .join(format!("mood-check-{}", uuid::Uuid::new_v4()));
            for (path, text) in files {
                let path = root.join(path);
                std::fs::create_dir_all(path.parent().unwrap()).unwrap();
                std::fs::write(path, text).unwrap();
            }
            Self(root)
        }

        async fn check(&self) -> ProjectCheck {
            let caches = self.0.join("caches");
            check(self.0.clone(), caches, &Stop::default())
                .await
                .unwrap()
        }
    }

    impl Drop for Folder {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn configs_past_the_limit_are_named() {
        let mut names = vec!["node_modules/typescript/bin/tsc".to_owned()];
        names.extend((10..MAX_CONFIGS + 12).map(|count| format!("p{count}/tsconfig.json")));
        let files: Vec<_> = names.iter().map(|name| (name.as_str(), "")).collect();
        let folder = Folder::new(&files);
        let found = plans(&folder.0);
        assert_eq!(found.list.len(), MAX_CONFIGS);
        assert_eq!(
            found.skipped,
            [70, 71].map(|count| Skipped::new(
                SkipReason::TooMany,
                &folder.0.join(format!("p{count}/tsconfig.json"))
            ))
        );
    }

    #[cfg(unix)]
    #[test]
    fn a_compiler_that_came_with_the_clone_is_not_run() {
        crate::git::source_control::assume_git_ready();
        let folder = Folder::new(&[
            ("node_modules/typescript/bin/tsc", ""),
            ("tsconfig.json", ""),
        ]);
        let git = |args: &[&str]| {
            let mut command = std::process::Command::new("git");
            assert!(
                command
                    .args(args)
                    .current_dir(&folder.0)
                    .status()
                    .unwrap()
                    .success()
            );
        };
        git(&["init", "-q"]);
        assert_eq!(plans(&folder.0).list.len(), 1);
        git(&["add", "-f", "node_modules/typescript/bin/tsc"]);
        let found = plans(&folder.0);
        assert_eq!(found.list, []);
        assert_eq!(
            found.skipped,
            [Skipped::new(
                SkipReason::CommittedCompiler,
                &folder.0.join("node_modules/typescript")
            )]
        );
    }

    #[tokio::test]
    async fn a_build_script_that_panics_is_a_failure_whatever_else_was_said() {
        let folder = Folder::new(&[
            (
                "Cargo.toml",
                "[package]\nname = \"a\"\nedition = \"2021\"\n",
            ),
            ("src/lib.rs", ""),
            ("build.rs", "fn main() { let unused = 1; panic!(\"no\") }"),
        ]);
        let done = folder.check().await;
        assert_eq!(done.problems.len(), 1, "{:?}", done.problems);
        assert_eq!(done.problems[0].severity, "warning");
        assert_eq!(done.runs[0].gap, Some(Gap::Failed));
        let said = done.runs[0].said.as_deref().unwrap();
        assert!(said.contains("custom build command"), "{said}");
    }

    #[tokio::test]
    async fn a_crate_outside_the_workspace_is_named() {
        let member = "[package]\nname = \"m\"\nedition = \"2021\"\n";
        let other = "[package]\nname = \"o\"\nedition = \"2021\"\n[workspace]\n";
        let folder = Folder::new(&[
            (
                "Cargo.toml",
                "[workspace]\nmembers = [\"m\"]\nresolver = \"2\"\n",
            ),
            ("m/Cargo.toml", member),
            ("m/src/lib.rs", "fn f() -> u8 { \"\" }"),
            ("fuzz/Cargo.toml", other),
            ("fuzz/src/lib.rs", ""),
        ]);
        let done = folder.check().await;
        assert_eq!(done.runs[0].gap, None);
        assert_eq!(done.problems[0].severity, "error");
        assert_eq!(
            done.skipped,
            [Skipped::new(
                SkipReason::OutsideWorkspace,
                &folder.0.join("fuzz")
            )]
        );
    }

    #[tokio::test]
    async fn endless_output_ends_the_run() {
        let mut lines = 0;
        let end = follow(
            Path::new("yes"),
            &[],
            Path::new("/"),
            &Stop::default(),
            1000,
            |_| lines += 1,
            |_| (),
        )
        .await;
        assert!(matches!(end, Err(End::Gap(Gap::TooMuchOutput))));
        assert_eq!(lines, 500);
    }

    #[cfg(unix)]
    async fn wait_until(what: &str, is_true: impl Fn() -> bool) {
        for _ in 0..200 {
            if is_true() {
                return;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        panic!("{what}");
    }

    #[cfg(unix)]
    async fn grandchild_ends_with(end: impl FnOnce(&Checks)) {
        let folder = Folder::new(&[("a", "")]);
        let checks = Checks::default();
        let stop = checks.begin("ide", "/p");
        let other = checks.begin("main", "/p");
        let script = "sleep 60 & echo $! > pid; wait".to_owned();
        let root = folder.0.clone();
        let running = tokio::spawn(async move {
            let args = ["-c".to_owned(), script];
            let shell = Path::new("/bin/sh");
            follow(shell, &args, &root, &stop, 1000, |_| (), |_| ()).await
        });
        let pid = || -> Option<libc::pid_t> {
            let text = std::fs::read_to_string(folder.0.join("pid")).ok()?;
            text.trim().parse().ok()
        };
        wait_until("no grandchild started", || pid().is_some()).await;
        let pid = pid().unwrap();
        // SAFETY: signal 0 only asks whether the process is there.
        let is_alive = || unsafe { libc::kill(pid, 0) } == 0;
        assert!(is_alive());
        end(&checks);
        wait_until("the grandchild lives on", || !is_alive()).await;
        assert!(matches!(running.await.unwrap(), Err(End::Stopped)));
        assert_eq!(other.group.load(Ordering::Relaxed), 0);
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn quitting_ends_a_check_with_all_it_started() {
        grandchild_ends_with(Checks::kill_all_now).await;
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn closing_a_window_ends_its_check_with_all_it_started() {
        grandchild_ends_with(|checks| {
            checks.stop_window("ide");
            assert_eq!(checks.lock().len(), 1);
        })
        .await;
    }
}
