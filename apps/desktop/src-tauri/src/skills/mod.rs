pub mod fetch;
pub mod install;
pub mod link;
pub mod scan;

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::sync::mpsc;
use std::time::Duration;

use notify::{RecursiveMode, Watcher};
use serde::Serialize;
use tauri::{AppHandle, Emitter, State};

use crate::error::{AppError, AppResult, blocking};
use crate::workspace::fs::known_roots;

use fetch::Candidate;
use install::{DeleteUndo, Layout};
use scan::{ProjectRef, SkillScan};

const CHANGE_DEBOUNCE: Duration = Duration::from_millis(400);

struct Inspected {
    _dir: tempfile::TempDir,
    root: PathBuf,
    candidates: Vec<Candidate>,
}

struct Watching {
    folders: Vec<PathBuf>,
    _watcher: notify::RecommendedWatcher,
}

#[derive(Default)]
pub struct Skills {
    watching: Mutex<Option<Watching>>,
    inspections: Mutex<HashMap<String, Inspected>>,
    undos: Mutex<HashMap<String, DeleteUndo>>,
}

fn poisoned(error: impl std::fmt::Display) -> AppError {
    AppError::msg(error.to_string())
}

fn home() -> AppResult<PathBuf> {
    std::env::home_dir().ok_or_else(|| AppError::msg("Could not find your home folder."))
}

fn canonical(path: &Path) -> Option<PathBuf> {
    path.canonicalize().ok()
}

// A change burst (an install writes many files) becomes one `skills-changed` once the folders are quiet.
fn watch(app: &AppHandle, folders: &[PathBuf]) -> AppResult<notify::RecommendedWatcher> {
    let (sender, receiver) = mpsc::channel::<()>();
    let mut watcher = notify::recommended_watcher(move |result: notify::Result<notify::Event>| {
        if result.is_ok() {
            let _ = sender.send(());
        }
    })?;
    for folder in folders {
        watcher.watch(folder, RecursiveMode::Recursive)?;
    }
    let app = app.clone();
    std::thread::spawn(move || {
        while receiver.recv().is_ok() {
            while receiver.recv_timeout(CHANGE_DEBOUNCE).is_ok() {}
            let _ = app.emit("skills-changed", ());
        }
    });
    Ok(watcher)
}

#[tauri::command]
pub async fn skills_scan(
    app: AppHandle,
    state: State<'_, Skills>,
    projects: Vec<ProjectRef>,
) -> AppResult<SkillScan> {
    let home = home()?;
    // Skill paths are canonical, so the home they are shown against must be too.
    let home = canonical(&home).unwrap_or(home);
    let (result, existing) = blocking(move || {
        let folders = scan::all_folders(&home, &projects);
        let existing: Vec<PathBuf> = folders
            .iter()
            .filter(|folder| folder.path.is_dir())
            .map(|folder| folder.path.clone())
            .collect();
        Ok((scan::scan(&home, &folders), existing))
    })
    .await?;
    let mut watching = state.watching.lock().map_err(poisoned)?;
    if watching
        .as_ref()
        .is_none_or(|current| current.folders != existing)
    {
        *watching = None;
        // The list is already read: a watcher that cannot start (a watch limit, a folder just removed) only means
        // no live refresh, and the next scan tries again.
        match watch(&app, &existing) {
            Ok(watcher) => {
                *watching = Some(Watching {
                    _watcher: watcher,
                    folders: existing,
                });
            }
            Err(error) => eprintln!("Could not watch the skill folders: {error}"),
        }
    }
    Ok(result)
}

#[tauri::command]
pub fn skills_unwatch(state: State<'_, Skills>) -> AppResult<()> {
    *state.watching.lock().map_err(poisoned)? = None;
    Ok(())
}

fn project_roots(app: &AppHandle) -> AppResult<Vec<PathBuf>> {
    Ok(known_roots(app)?
        .iter()
        .filter_map(|root| canonical(root))
        .collect())
}

fn deletable_roots(app: &AppHandle, home: &Path) -> AppResult<Vec<PathBuf>> {
    let mut specs = scan::home_folders(home);
    for root in project_roots(app)? {
        specs.extend(scan::project_folders(&ProjectRef {
            id: String::new(),
            name: String::new(),
            path: root.to_string_lossy().into_owned(),
        }));
    }
    Ok(specs
        .iter()
        .filter_map(|spec| canonical(&spec.path))
        .collect())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillDeleted {
    undo_id: Option<String>,
}

#[tauri::command]
pub async fn skills_delete(
    app: AppHandle,
    state: State<'_, Skills>,
    dir: String,
    links: Vec<String>,
) -> AppResult<SkillDeleted> {
    let home = home()?;
    let undo = blocking(move || {
        let roots = deletable_roots(&app, &home)?;
        let links: Vec<PathBuf> = links.iter().map(PathBuf::from).collect();
        let (dir, links) = install::checked_delete(Path::new(&dir), &links, &roots)?;
        install::delete_skill(&dir, &links, &install::trash_with_location)
    })
    .await?;
    if undo.trashed.is_none() {
        return Ok(SkillDeleted { undo_id: None });
    }
    let id = uuid::Uuid::new_v4().to_string();
    state
        .undos
        .lock()
        .map_err(poisoned)?
        .insert(id.clone(), undo);
    Ok(SkillDeleted { undo_id: Some(id) })
}

#[tauri::command]
pub async fn skills_undo_delete(state: State<'_, Skills>, id: String) -> AppResult<()> {
    let undo = state
        .undos
        .lock()
        .map_err(poisoned)?
        .remove(&id)
        .ok_or_else(|| AppError::msg("This delete can no longer be undone."))?;
    blocking(move || install::undo_delete(&undo)).await
}

// The target is Home or a project the app knows from its saved state, never a folder the web view names freely.
fn target_base(app: &AppHandle, project: Option<&str>) -> AppResult<PathBuf> {
    let Some(project) = project else {
        return home();
    };
    let wanted = canonical(Path::new(project))
        .ok_or_else(|| AppError::msg("The project folder no longer exists."))?;
    if !project_roots(app)?.contains(&wanted) {
        return Err(AppError::msg(
            "Skills can only be installed into an added project.",
        ));
    }
    Ok(wanted)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InspectedSkill {
    #[serde(flatten)]
    candidate: Candidate,
    exists: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillInspection {
    id: String,
    source: String,
    skills: Vec<InspectedSkill>,
}

#[tauri::command]
pub async fn skills_inspect(
    app: AppHandle,
    state: State<'_, Skills>,
    link: String,
    project: Option<String>,
) -> AppResult<SkillInspection> {
    let parsed = link::parse_link(&link)?;
    let base = target_base(&app, project.as_deref())?;
    state.inspections.lock().map_err(poisoned)?.clear();
    let dir = tempfile::Builder::new()
        .prefix("mood-code-skill-")
        .tempdir()?;
    let root = fetch::fetch(&parsed, dir.path()).await?;
    let skill = match &parsed {
        link::SkillLink::Repo { skill, .. } => skill.clone(),
        _ => None,
    };
    let label = parsed.label();
    let (root, candidates) = blocking(move || {
        let candidates = fetch::narrow(fetch::find_candidates(&root), skill.as_deref(), &label)?;
        Ok((root, candidates))
    })
    .await?;
    let layout = Layout::of(&base);
    let skills = candidates
        .iter()
        .map(|candidate| InspectedSkill {
            exists: layout.is_taken(&candidate.install_name),
            candidate: candidate.clone(),
        })
        .collect();
    let id = uuid::Uuid::new_v4().to_string();
    state.inspections.lock().map_err(poisoned)?.insert(
        id.clone(),
        Inspected {
            _dir: dir,
            root,
            candidates,
        },
    );
    Ok(SkillInspection {
        id,
        source: parsed.label(),
        skills,
    })
}

fn trash_discard(path: &Path) -> AppResult<()> {
    install::trash_with_location(path).map(|_| ())
}

#[tauri::command]
pub async fn skills_install(
    app: AppHandle,
    state: State<'_, Skills>,
    id: String,
    keys: Vec<String>,
    project: Option<String>,
    replace: bool,
) -> AppResult<Vec<String>> {
    let base = target_base(&app, project.as_deref())?;
    let inspected = state
        .inspections
        .lock()
        .map_err(poisoned)?
        .remove(&id)
        .ok_or_else(|| AppError::msg("This review has expired. Inspect the link again."))?;
    blocking(move || {
        let chosen: Vec<&Candidate> = inspected
            .candidates
            .iter()
            .filter(|candidate| keys.contains(&candidate.key))
            .collect();
        if chosen.is_empty() {
            return Err(AppError::msg("Pick at least one skill to install."));
        }
        let mut installed = Vec::new();
        for candidate in chosen {
            let source = if candidate.key == "." {
                inspected.root.clone()
            } else {
                inspected.root.join(&candidate.key)
            };
            install::install_skill(
                &source,
                &base,
                &candidate.install_name,
                replace,
                &trash_discard,
            )?;
            installed.push(candidate.install_name.clone());
        }
        drop(inspected);
        Ok(installed)
    })
    .await
}

#[tauri::command]
pub fn skills_discard(state: State<'_, Skills>, id: String) -> AppResult<()> {
    state.inspections.lock().map_err(poisoned)?.remove(&id);
    Ok(())
}
