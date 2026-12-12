pub mod files;
pub mod hooks;
pub mod mcp;
pub mod registry;
pub mod sync;

use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{AppHandle, Emitter, State};

use crate::agents::AgentKind;
use crate::app::store::data_dir;
use crate::error::{AppError, AppResult, blocking};
use crate::providers::Providers;
use crate::skills::scan::{ProjectRef, project_folders};
use crate::workspace::fs::known_roots;

use files::{Allowed, WriteOutcome};
use hooks::{HookTest, OffHook};
use mcp::{McpServer, Transport};
use registry::{
    AGENTS, AgentDef, AgentId, Format, HookDir, HookFormat, PROJECT_CONFIGS, PROJECT_INSTRUCTIONS,
    SHARED_DIR, SHARED_HOOKS, SHARED_MAIN, SHARED_MCP, SHARED_README, SHARED_SKILLS, agent,
    detected, format_for,
};
use sync::{OpResult, Plan, ProblemKind, Skipped, SyncReport};

const POLL_EVERY: Duration = Duration::from_secs(1);
const SKILL_FILES_CAP: usize = 200;

struct Watching {
    stop: Arc<AtomicBool>,
}

impl Drop for Watching {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Relaxed);
    }
}

#[derive(Default)]
pub struct Hub {
    plans: Mutex<HashMap<String, Plan>>,
    watching: Mutex<Option<Watching>>,
}

fn poisoned(error: impl std::fmt::Display) -> AppError {
    AppError::msg(error.to_string())
}

fn home() -> AppResult<PathBuf> {
    std::env::home_dir().ok_or_else(|| AppError::msg("Could not find your home folder."))
}

fn now_ms() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

fn hub_dir(app: &AppHandle) -> AppResult<PathBuf> {
    Ok(data_dir(app)?.join("agent-hub"))
}

fn path_text(path: &Path) -> String {
    path.to_string_lossy().into_owned()
}

fn claude_profiles(providers: &Providers, home: &Path) -> Vec<PathBuf> {
    let default = home.join(".claude");
    let mut dirs: Vec<PathBuf> = providers
        .list()
        .unwrap_or_default()
        .into_iter()
        .filter(|instance| instance.kind == AgentKind::Claude)
        .filter_map(|instance| instance.config_dir)
        .map(PathBuf::from)
        .filter(|dir| dir.is_absolute() && dir.is_dir() && *dir != default)
        .collect();
    dirs.sort();
    dirs.dedup();
    dirs
}

const PROFILE_FILES: [&str; 4] = [
    "CLAUDE.md",
    "settings.json",
    "settings.local.json",
    ".claude.json",
];

fn variants(path: PathBuf) -> Vec<PathBuf> {
    let canonical = path
        .parent()
        .and_then(|parent| parent.canonicalize().ok())
        .zip(path.file_name())
        .map(|(parent, name)| parent.join(name));
    match canonical {
        Some(canonical) if canonical != path => vec![path, canonical],
        _ => vec![path],
    }
}

fn allowed(app: &AppHandle, providers: &Providers, home: &Path) -> AppResult<Allowed> {
    let mut files = Vec::new();
    let mut trees = vec![home.join(SHARED_DIR)];
    for def in &AGENTS {
        files.extend(def.instruction_files(home));
        files.extend(def.hooks.iter().map(|hook| home.join(hook.path)));
        files.extend(def.configs.iter().map(|config| home.join(config.path)));
        trees.extend(def.skills_dir(home));
        match def.hook_dir {
            Some(HookDir::JsonFiles(dir, _) | HookDir::Manifests(dir, _)) => {
                trees.push(home.join(dir))
            }
            None => {}
        }
    }
    for dir in claude_profiles(providers, home) {
        files.extend(PROFILE_FILES.iter().map(|name| dir.join(name)));
        trees.push(dir.join("skills"));
    }
    for root in known_roots(app)? {
        files.extend(PROJECT_INSTRUCTIONS.iter().map(|(name, _)| root.join(name)));
        files.extend(PROJECT_CONFIGS.iter().map(|(name, _, _)| root.join(name)));
        let project = ProjectRef {
            id: String::new(),
            name: String::new(),
            path: path_text(&root),
        };
        trees.extend(
            project_folders(&project)
                .into_iter()
                .map(|folder| folder.path),
        );
    }
    Ok(Allowed {
        files: files.into_iter().flat_map(variants).collect(),
        trees: trees.into_iter().flat_map(variants).collect(),
    })
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HubAgent {
    id: AgentId,
    tag: &'static str,
    name: &'static str,
    home: String,
    skills: Option<String>,
    reads_shared_skills: bool,
    instructions: Option<String>,
    hooks: bool,
    mcp: Option<String>,
}

fn agent_view(def: &AgentDef, home: &Path) -> HubAgent {
    let agent_home = def
        .homes
        .iter()
        .map(|dir| home.join(dir))
        .find(|dir| dir.is_dir())
        .unwrap_or_else(|| home.join(def.homes[0]));
    HubAgent {
        id: def.id,
        tag: def.tag,
        name: def.name,
        home: path_text(&agent_home),
        skills: def.skills_dir(home).map(|dir| path_text(&dir)),
        reads_shared_skills: def.reads_shared_skills,
        instructions: def
            .instruction_files(home)
            .first()
            .map(|file| path_text(file)),
        hooks: def.supports_hooks(),
        mcp: def
            .mcp_config()
            .map(|(path, _)| path_text(&home.join(path))),
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HubAgents {
    home: String,
    shared: String,
    agents: Vec<HubAgent>,
}

#[tauri::command]
pub async fn hub_agents() -> AppResult<HubAgents> {
    let home = home()?;
    blocking(move || {
        Ok(HubAgents {
            shared: path_text(&home.join(SHARED_DIR)),
            agents: detected(&home)
                .iter()
                .map(|def| agent_view(def, &home))
                .collect(),
            home: path_text(&home),
        })
    })
    .await
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncCheck {
    #[serde(flatten)]
    report: SyncReport,
    checked_at: i64,
}

#[tauri::command]
pub async fn hub_sync_check() -> AppResult<SyncCheck> {
    let home = home()?;
    blocking(move || {
        Ok(SyncCheck {
            report: sync::check(&home, &detected(&home)),
            checked_at: now_ms(),
        })
    })
    .await
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanView {
    id: String,
    #[serde(flatten)]
    plan: Plan,
}

fn store_plan(state: &Hub, plan: Plan) -> AppResult<PlanView> {
    let id = uuid::Uuid::new_v4().to_string();
    let mut plans = state.plans.lock().map_err(poisoned)?;
    plans.clear();
    plans.insert(id.clone(), plan.clone());
    Ok(PlanView { id, plan })
}

#[tauri::command]
pub async fn hub_sync_plan(state: State<'_, Hub>, kinds: Vec<ProblemKind>) -> AppResult<PlanView> {
    let home = home()?;
    let plan = blocking(move || Ok(sync::plan(&home, &detected(&home), &kinds))).await?;
    store_plan(&state, plan)
}

#[tauri::command]
pub async fn hub_mcp_plan(
    state: State<'_, Hub>,
    server: McpServer,
    agents: Vec<AgentId>,
) -> AppResult<PlanView> {
    let home = home()?;
    let server = checked_server(server)?;
    let plan = blocking(move || {
        let mut plan = Plan::default();
        for id in agents {
            let def = agent(id);
            match sync::mcp_op(&home, def, &server) {
                Ok(op) => plan.ops.push(op),
                Err(reason) => plan.skipped.push(Skipped {
                    path: def
                        .mcp_config()
                        .map(|(path, _)| path_text(&home.join(path)))
                        .unwrap_or_default(),
                    reason,
                }),
            }
        }
        Ok(plan)
    })
    .await?;
    store_plan(&state, plan)
}

fn checked_server(server: McpServer) -> AppResult<McpServer> {
    let name = server.name.trim();
    if name.is_empty()
        || name
            .chars()
            .any(|c| c.is_whitespace() || c == '.' || c == '"')
    {
        return Err(AppError::msg(
            "Name the server with letters, digits, - or _.",
        ));
    }
    let has_target = match server.transport {
        Transport::Stdio => server
            .command
            .as_deref()
            .is_some_and(|command| !command.trim().is_empty()),
        Transport::Http => server
            .url
            .as_deref()
            .is_some_and(|url| url.starts_with("http")),
    };
    if !has_target {
        return Err(AppError::msg(
            "A server needs a command, or a URL that starts with http.",
        ));
    }
    Ok(McpServer {
        name: name.to_owned(),
        ..server
    })
}

#[tauri::command]
pub async fn hub_sync_apply(
    app: AppHandle,
    state: State<'_, Hub>,
    providers: State<'_, Providers>,
    id: String,
) -> AppResult<Vec<OpResult>> {
    let plan = state
        .plans
        .lock()
        .map_err(poisoned)?
        .remove(&id)
        .ok_or_else(|| AppError::msg("This review has expired. Check again."))?;
    let home = home()?;
    let allowed = allowed(&app, &providers, &home)?;
    let backups = hub_dir(&app)?.join("backups");
    blocking(move || {
        let discard = |path: &Path| crate::skills::install::trash_with_location(path).map(|_| ());
        Ok(sync::apply(
            &plan,
            &sync::ApplyContext {
                allowed: &allowed,
                backups: &backups,
                now_ms: now_ms(),
                discard: &discard,
            },
        ))
    })
    .await
}

#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Section {
    Instructions,
    Hooks,
    Configs,
}

#[derive(Serialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum GroupKind {
    Shared,
    Profiles,
    Agent { agent: AgentId },
    AgentHome,
    Projects,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectTag {
    id: String,
    name: String,
}

#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct HubFile {
    path: String,
    exists: bool,
    readers: Vec<AgentId>,
    project: Option<ProjectTag>,
    pointer: Option<String>,
    mcp: Option<usize>,
    hooks: Option<usize>,
    hook_format: Option<HookFormat>,
    is_source: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileGroup {
    kind: GroupKind,
    folder: Option<String>,
    files: Vec<HubFile>,
}

fn file(path: &Path, readers: Vec<AgentId>) -> HubFile {
    HubFile {
        path: path_text(path),
        exists: path.is_file(),
        readers,
        ..HubFile::default()
    }
}

fn pointer(path: &Path) -> Option<String> {
    let text = std::fs::read_to_string(path).ok()?;
    let text = text.trim();
    (text.starts_with('@') && !text.contains('\n')).then(|| text.to_owned())
}

fn readers_of_main(home: &Path, agents: &[&AgentDef]) -> Vec<AgentId> {
    agents
        .iter()
        .filter(|def| {
            def.instruction_files(home)
                .first()
                .and_then(|file| std::fs::read_to_string(file).ok())
                .is_some_and(|text| text.contains(SHARED_MAIN))
        })
        .map(|def| def.id)
        .collect()
}

fn instruction_groups(
    home: &Path,
    agents: &[&AgentDef],
    profiles: &[PathBuf],
    projects: &[ProjectRef],
) -> Vec<FileGroup> {
    let mut groups = vec![FileGroup {
        kind: GroupKind::Shared,
        folder: Some(path_text(&home.join(SHARED_DIR))),
        files: vec![
            file(&home.join(SHARED_README), Vec::new()),
            file(&home.join(SHARED_MAIN), readers_of_main(home, agents)),
        ],
    }];
    if agents.iter().any(|def| def.id == AgentId::Claude) || !profiles.is_empty() {
        let mut files: Vec<HubFile> = agent(AgentId::Claude)
            .instruction_files(home)
            .iter()
            .map(|path| file(path, vec![AgentId::Claude]))
            .collect();
        files.extend(
            profiles
                .iter()
                .map(|dir| file(&dir.join("CLAUDE.md"), vec![AgentId::Claude])),
        );
        for entry in &mut files {
            entry.pointer = pointer(Path::new(&entry.path));
        }
        groups.push(FileGroup {
            kind: GroupKind::Profiles,
            folder: None,
            files,
        });
    }
    let home_files: Vec<HubFile> = agents
        .iter()
        .filter(|def| def.id != AgentId::Claude)
        .flat_map(|def| {
            def.instruction_files(home)
                .into_iter()
                .map(|path| file(&path, vec![def.id]))
        })
        .collect();
    if !home_files.is_empty() {
        groups.push(FileGroup {
            kind: GroupKind::AgentHome,
            folder: None,
            files: home_files,
        });
    }
    let mut project_files = Vec::new();
    for project in projects {
        for (name, readers) in PROJECT_INSTRUCTIONS {
            let path = Path::new(&project.path).join(name);
            if !path.is_file() {
                continue;
            }
            project_files.push(HubFile {
                pointer: pointer(&path),
                project: Some(ProjectTag {
                    id: project.id.clone(),
                    name: project.name.clone(),
                }),
                ..file(&path, readers.to_vec())
            });
        }
    }
    if !project_files.is_empty() {
        groups.push(FileGroup {
            kind: GroupKind::Projects,
            folder: None,
            files: project_files,
        });
    }
    groups
}

pub fn hook_count(format: HookFormat, text: &str) -> usize {
    if format == HookFormat::Hermes {
        return 1;
    }
    let Ok(doc) = files::parse_json(Format::Json, text) else {
        return 0;
    };
    let arrays = |value: &Value| -> Vec<Value> {
        value
            .as_object()
            .into_iter()
            .flatten()
            .filter_map(|(_, list)| list.as_array())
            .flatten()
            .cloned()
            .collect()
    };
    match format {
        HookFormat::Claude => arrays(&doc["hooks"])
            .iter()
            .map(|group| group["hooks"].as_array().map_or(0, Vec::len))
            .sum(),
        HookFormat::Cursor | HookFormat::Copilot => arrays(&doc["hooks"]).len(),
        HookFormat::Antigravity => doc
            .as_object()
            .into_iter()
            .flatten()
            .map(|(_, named)| arrays(named).len())
            .sum(),
        HookFormat::Hermes => 1,
    }
}

fn hook_groups(home: &Path, agents: &[&AgentDef]) -> Vec<FileGroup> {
    agents
        .iter()
        .filter(|def| def.supports_hooks())
        .map(|def| {
            let mut entries = def.hook_files(home);
            if entries.is_empty()
                && let Some(HookDir::JsonFiles(dir, format)) = def.hook_dir
            {
                entries.push((home.join(dir).join("hooks.json"), format));
            }
            let files = entries
                .into_iter()
                .map(|(path, format)| {
                    let hooks = std::fs::read_to_string(&path)
                        .ok()
                        .map(|text| hook_count(format, &text));
                    HubFile {
                        hooks,
                        hook_format: Some(format),
                        ..file(&path, vec![def.id])
                    }
                })
                .collect();
            FileGroup {
                kind: GroupKind::Agent { agent: def.id },
                folder: Some(agent_view(def, home).home),
                files,
            }
        })
        .collect()
}

fn mcp_count(path: &Path, dialect: Option<registry::McpDialect>) -> Option<usize> {
    let dialect = dialect?;
    let servers = mcp::list_file(path, format_for(path), dialect).ok()?;
    (!servers.is_empty()).then_some(servers.len())
}

fn config_groups(
    home: &Path,
    agents: &[&AgentDef],
    profiles: &[PathBuf],
    projects: &[ProjectRef],
) -> Vec<FileGroup> {
    let mut groups = Vec::new();
    for def in agents.iter().filter(|def| !def.configs.is_empty()) {
        let mut files: Vec<HubFile> = def
            .configs
            .iter()
            .map(|config| {
                let path = home.join(config.path);
                HubFile {
                    mcp: mcp_count(&path, config.mcp),
                    ..file(&path, vec![def.id])
                }
            })
            .collect();
        if def.id == AgentId::Claude {
            for dir in profiles {
                for name in ["settings.json", ".claude.json"] {
                    let path = dir.join(name);
                    if path.is_file() {
                        files.push(HubFile {
                            mcp: mcp_count(
                                &path,
                                (name == ".claude.json").then_some(registry::McpDialect::Claude),
                            ),
                            ..file(&path, vec![def.id])
                        });
                    }
                }
            }
        }
        groups.push(FileGroup {
            kind: GroupKind::Agent { agent: def.id },
            folder: Some(agent_view(def, home).home),
            files,
        });
    }
    let shared = home.join(SHARED_MCP);
    groups.push(FileGroup {
        kind: GroupKind::Shared,
        folder: Some(path_text(&home.join(SHARED_DIR))),
        files: vec![HubFile {
            is_source: true,
            mcp: mcp_count(&shared, Some(registry::McpDialect::Claude)),
            ..file(&shared, Vec::new())
        }],
    });
    let mut project_files = Vec::new();
    for project in projects {
        for (name, reader, dialect) in PROJECT_CONFIGS {
            let path = Path::new(&project.path).join(name);
            if path.is_file() {
                project_files.push(HubFile {
                    mcp: mcp_count(&path, dialect),
                    project: Some(ProjectTag {
                        id: project.id.clone(),
                        name: project.name.clone(),
                    }),
                    ..file(&path, vec![reader])
                });
            }
        }
    }
    if !project_files.is_empty() {
        groups.push(FileGroup {
            kind: GroupKind::Projects,
            folder: None,
            files: project_files,
        });
    }
    groups
}

#[tauri::command]
pub async fn hub_files(
    providers: State<'_, Providers>,
    section: Section,
    projects: Vec<ProjectRef>,
) -> AppResult<Vec<FileGroup>> {
    let home = home()?;
    let profiles = claude_profiles(&providers, &home);
    blocking(move || {
        let agents = detected(&home);
        Ok(match section {
            Section::Instructions => instruction_groups(&home, &agents, &profiles, &projects),
            Section::Hooks => hook_groups(&home, &agents),
            Section::Configs => config_groups(&home, &agents, &profiles, &projects),
        })
    })
    .await
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HubText {
    path: String,
    text: String,
    version: String,
    format: Format,
    exists: bool,
}

#[tauri::command]
pub async fn hub_read(path: String) -> AppResult<HubText> {
    blocking(move || {
        let file = PathBuf::from(&path);
        let (text, version) = files::read_text(&file)?;
        Ok(HubText {
            exists: text.is_some(),
            text: text.unwrap_or_default(),
            version,
            format: format_for(&file),
            path,
        })
    })
    .await
}

#[tauri::command]
pub async fn hub_version(path: String) -> AppResult<String> {
    blocking(move || files::version_at(Path::new(&path))).await
}

#[tauri::command]
pub async fn hub_write(
    app: AppHandle,
    providers: State<'_, Providers>,
    path: String,
    text: String,
    base: String,
) -> AppResult<WriteOutcome> {
    let home = home()?;
    let allowed = allowed(&app, &providers, &home)?;
    let backups = hub_dir(&app)?.join("backups");
    blocking(move || {
        let file = PathBuf::from(&path);
        allowed.require(&file)?;
        files::write(&file, &text, &base, format_for(&file), &backups, now_ms())
    })
    .await
}

#[tauri::command]
pub async fn hub_restore(
    app: AppHandle,
    providers: State<'_, Providers>,
    path: String,
    backup: String,
) -> AppResult<WriteOutcome> {
    let home = home()?;
    let allowed = allowed(&app, &providers, &home)?;
    let backups = hub_dir(&app)?.join("backups");
    blocking(move || {
        let file = PathBuf::from(&path);
        allowed.require(&file)?;
        let saved = PathBuf::from(&backup)
            .canonicalize()
            .map_err(|_| AppError::msg("That backup is gone."))?;
        if !backups
            .canonicalize()
            .is_ok_and(|root| saved.starts_with(root))
        {
            return Err(AppError::msg("That is not an Agent Hub backup."));
        }
        let text = String::from_utf8(std::fs::read(&saved)?)
            .map_err(|_| AppError::msg("That backup is not text."))?;
        let target = if file.is_symlink() {
            file.canonicalize()?
        } else {
            file.clone()
        };
        let base = files::version_at(&target)?;
        files::write(&file, &text, &base, format_for(&file), &backups, now_ms())
    })
    .await
}

fn walk(dir: &Path, depth: usize, out: &mut Vec<String>) {
    let Ok(listing) = std::fs::read_dir(dir) else {
        return;
    };
    let mut entries: Vec<PathBuf> = listing
        .flatten()
        .filter(|entry| !entry.file_name().to_string_lossy().starts_with('.'))
        .map(|entry| entry.path())
        .collect();
    entries.sort();
    for entry in entries {
        if out.len() >= SKILL_FILES_CAP {
            return;
        }
        if entry.is_dir() {
            if depth > 0 {
                walk(&entry, depth - 1, out);
            }
        } else {
            out.push(path_text(&entry));
        }
    }
}

#[tauri::command]
pub async fn hub_skill_files(dir: String) -> AppResult<Vec<String>> {
    blocking(move || {
        let root = PathBuf::from(dir);
        if !root.join("SKILL.md").is_file() {
            return Err(AppError::msg("That is not a skill folder."));
        }
        let mut out = Vec::new();
        walk(&root, 3, &mut out);
        Ok(out)
    })
    .await
}

fn valid_skill_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 64
        && !name.starts_with('-')
        && name
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
}

pub fn create_skill(home: &Path, agents: &[&AgentDef], name: &str) -> AppResult<PathBuf> {
    if !valid_skill_name(name) {
        return Err(AppError::msg(
            "Use lowercase letters, digits and hyphens, up to 64 characters.",
        ));
    }
    let dir = home.join(SHARED_SKILLS).join(name);
    let taken = std::iter::once(dir.clone()).chain(
        agents
            .iter()
            .filter_map(|def| def.skills_dir(home))
            .map(|skills| skills.join(name)),
    );
    if taken
        .into_iter()
        .any(|path| std::fs::symlink_metadata(path).is_ok())
    {
        return Err(AppError::msg(format!(
            "A skill named {name} already exists."
        )));
    }
    std::fs::create_dir_all(&dir)?;
    let file = dir.join("SKILL.md");
    let text = format!(
        "---\nname: {name}\ndescription: Say what this skill does and when an agent should use it.\n---\n\n# {name}\n\nThe steps an agent follows.\n"
    );
    crate::workspace::fs::write_atomic(&file, text.as_bytes())?;
    for def in agents.iter().filter(|def| def.needs_skill_links()) {
        if let Some(skills) = def.skills_dir(home) {
            sync::link_skill(&skills.join(name), &dir)?;
        }
    }
    Ok(file)
}

#[tauri::command]
pub async fn hub_skill_create(name: String) -> AppResult<String> {
    let home = home()?;
    blocking(move || {
        let file = create_skill(&home, &detected(&home), name.trim())?;
        Ok(path_text(&file))
    })
    .await
}

#[tauri::command]
pub async fn hub_hook_test(
    command: String,
    event: String,
    timeout: Option<u64>,
) -> AppResult<HookTest> {
    hooks::test(&command, &event, timeout).await
}

#[tauri::command]
pub async fn hub_hooks_off(app: AppHandle, path: String) -> AppResult<Vec<OffHook>> {
    let store = hub_dir(&app)?.join("hooks-off.json");
    blocking(move || hooks::off_hooks(&store, &path)).await
}

#[tauri::command]
pub async fn hub_hooks_off_set(app: AppHandle, path: String, hooks: Vec<OffHook>) -> AppResult<()> {
    let store = hub_dir(&app)?.join("hooks-off.json");
    blocking(move || hooks::set_off_hooks(&store, &path, hooks)).await
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct McpEntry {
    agent: Option<AgentId>,
    file: String,
    server: McpServer,
}

#[derive(Debug, Clone, Copy, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum McpState {
    Ok,
    SignIn,
    Error,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct McpRow {
    name: String,
    entries: Vec<McpEntry>,
    state: McpState,
}

fn needs_sign_in(home: &Path) -> BTreeSet<String> {
    std::fs::read(home.join(".claude/mcp-needs-auth-cache.json"))
        .ok()
        .and_then(|bytes| serde_json::from_slice::<serde_json::Map<String, Value>>(&bytes).ok())
        .map(|map| map.into_iter().map(|(name, _)| name).collect())
        .unwrap_or_default()
}

pub fn mcp_rows(home: &Path, agents: &[&AgentDef]) -> Vec<McpRow> {
    let mut rows: BTreeMap<String, Vec<McpEntry>> = BTreeMap::new();
    let shared = home.join(SHARED_MCP);
    let mut sources: Vec<(Option<AgentId>, PathBuf, registry::McpDialect)> =
        vec![(None, shared, registry::McpDialect::Claude)];
    for def in agents {
        if let Some((path, dialect)) = def.mcp_config() {
            sources.push((Some(def.id), home.join(path), dialect));
        }
    }
    for (agent_id, path, dialect) in sources {
        let Ok(servers) = mcp::list_file(&path, format_for(&path), dialect) else {
            continue;
        };
        for server in servers {
            rows.entry(server.name.clone()).or_default().push(McpEntry {
                agent: agent_id,
                file: path_text(&path),
                server,
            });
        }
    }
    let sign_in = needs_sign_in(home);
    rows.into_iter()
        .map(|(name, entries)| {
            let broken = entries
                .iter()
                .any(|entry| entry.server.command.is_none() && entry.server.url.is_none());
            let state = if broken {
                McpState::Error
            } else if sign_in.contains(&name) {
                McpState::SignIn
            } else {
                McpState::Ok
            };
            McpRow {
                name,
                entries,
                state,
            }
        })
        .collect()
}

#[tauri::command]
pub async fn hub_mcp_list() -> AppResult<Vec<McpRow>> {
    let home = home()?;
    blocking(move || Ok(mcp_rows(&home, &detected(&home)))).await
}

type Stamp = Option<(SystemTime, u64)>;

fn stamp(path: &Path) -> Stamp {
    let meta = std::fs::metadata(path).ok()?;
    Some((meta.modified().unwrap_or(UNIX_EPOCH), meta.len()))
}

// The small folders whose entries matter: the shared folder and the hook folders. Skill folders have their own watcher.
fn polled_paths(home: &Path, files: &[PathBuf]) -> Vec<PathBuf> {
    let mut dirs = vec![home.join(SHARED_DIR), home.join(SHARED_HOOKS)];
    for def in &AGENTS {
        if let Some(HookDir::JsonFiles(dir, _) | HookDir::Manifests(dir, _)) = def.hook_dir {
            dirs.push(home.join(dir));
        }
    }
    let mut paths: BTreeSet<PathBuf> = files.iter().cloned().collect();
    for dir in dirs {
        for entry in std::fs::read_dir(&dir).into_iter().flatten().flatten() {
            let path = entry.path();
            if path.is_dir() {
                paths.extend(
                    std::fs::read_dir(&path)
                        .into_iter()
                        .flatten()
                        .flatten()
                        .map(|child| child.path()),
                );
            }
            paths.insert(path);
        }
        paths.insert(dir);
    }
    paths.into_iter().collect()
}

fn snapshot(paths: &[PathBuf]) -> BTreeMap<PathBuf, Stamp> {
    paths
        .iter()
        .map(|path| (path.clone(), stamp(path)))
        .collect()
}

pub fn changed_paths(
    before: &BTreeMap<PathBuf, Stamp>,
    after: &BTreeMap<PathBuf, Stamp>,
) -> Vec<String> {
    let keys: BTreeSet<&PathBuf> = before.keys().chain(after.keys()).collect();
    keys.into_iter()
        .filter(|path| before.get(*path).copied().flatten() != after.get(*path).copied().flatten())
        .map(|path| path_text(path))
        .collect()
}

// FSEvents watches a folder recursively even when asked not to, and `~/.claude` or `~/.codex` change many times a
// second while agents run, so the few files Agent Hub lists are polled instead.
fn poll(app: AppHandle, home: PathBuf, files: Vec<PathBuf>, stop: Arc<AtomicBool>) {
    let mut before = snapshot(&polled_paths(&home, &files));
    while !stop.load(Ordering::Relaxed) {
        std::thread::sleep(POLL_EVERY);
        if stop.load(Ordering::Relaxed) {
            break;
        }
        let after = snapshot(&polled_paths(&home, &files));
        let paths = changed_paths(&before, &after);
        before = after;
        if !paths.is_empty() {
            let _ = app.emit("hub-changed", paths);
        }
    }
}

#[tauri::command]
pub async fn hub_watch(
    app: AppHandle,
    state: State<'_, Hub>,
    providers: State<'_, Providers>,
) -> AppResult<()> {
    let home = home()?;
    let mut files = allowed(&app, &providers, &home)?.files;
    files.sort();
    files.dedup();
    let stop = Arc::new(AtomicBool::new(false));
    *state.watching.lock().map_err(poisoned)? = Some(Watching { stop: stop.clone() });
    std::thread::spawn(move || poll(app, home, files, stop));
    Ok(())
}

#[tauri::command]
pub fn hub_unwatch(state: State<'_, Hub>) -> AppResult<()> {
    *state.watching.lock().map_err(poisoned)? = None;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_new_skill_lands_in_the_shared_folder_with_links() {
        let dir = tempfile::tempdir().unwrap();
        let home = dir.path().canonicalize().unwrap();
        std::fs::create_dir_all(home.join(".claude")).unwrap();
        std::fs::create_dir_all(home.join(".codex")).unwrap();
        let agents = detected(&home);
        let file = create_skill(&home, &agents, "release-notes").unwrap();
        assert_eq!(file, home.join(".agents/skills/release-notes/SKILL.md"));
        assert!(home.join(".claude/skills/release-notes").is_symlink());
        assert!(!home.join(".codex/skills/release-notes").exists());
        assert!(create_skill(&home, &agents, "release-notes").is_err());
        assert!(create_skill(&home, &agents, "Bad Name").is_err());
        assert!(
            sync::check(&home, &agents)
                .problems
                .iter()
                .all(|problem| problem.kind != ProblemKind::SkillsNotLinked)
        );
    }

    #[test]
    fn a_poll_reports_files_that_changed_appeared_or_went() {
        let dir = tempfile::tempdir().unwrap();
        let home = dir.path().canonicalize().unwrap();
        let config = home.join(".cursor/mcp.json");
        std::fs::create_dir_all(home.join(".cursor")).unwrap();
        std::fs::write(&config, "{}").unwrap();
        let files = vec![config.clone()];
        let before = snapshot(&polled_paths(&home, &files));
        std::fs::write(&config, "{\"mcpServers\": {}}").unwrap();
        std::fs::create_dir_all(home.join(".agents")).unwrap();
        std::fs::write(home.join(".agents/main.md"), "# Shared").unwrap();
        let after = snapshot(&polled_paths(&home, &files));
        let changed = changed_paths(&before, &after);
        assert!(changed.contains(&path_text(&config)));
        assert!(changed.contains(&path_text(&home.join(".agents/main.md"))));
        assert!(changed_paths(&after, &after).is_empty());
    }

    #[test]
    fn hooks_are_counted_per_format() {
        let claude = r#"{"hooks": {"Stop": [{"hooks": [{"type": "command", "command": "a"}, {"type": "command", "command": "b"}]}]}}"#;
        assert_eq!(hook_count(HookFormat::Claude, claude), 2);
        let cursor = r#"{"version": 1, "hooks": {"stop": [{"command": "a"}], "preToolUse": [{"command": "b"}]}}"#;
        assert_eq!(hook_count(HookFormat::Cursor, cursor), 2);
        let antigravity = r#"{"gate": {"enabled": true, "PreToolUse": [{"command": "a"}]}}"#;
        assert_eq!(hook_count(HookFormat::Antigravity, antigravity), 1);
    }

    #[test]
    fn mcp_servers_are_merged_by_name_across_agents() {
        let dir = tempfile::tempdir().unwrap();
        let home = dir.path().canonicalize().unwrap();
        std::fs::create_dir_all(home.join(".cursor")).unwrap();
        std::fs::create_dir_all(home.join(".codex")).unwrap();
        std::fs::write(
            home.join(".cursor/mcp.json"),
            r#"{"mcpServers": {"context7": {"url": "https://mcp.context7.com/mcp"}}}"#,
        )
        .unwrap();
        std::fs::write(
            home.join(".codex/config.toml"),
            "[mcp_servers.context7]\nurl = \"https://mcp.context7.com/mcp\"\n[mcp_servers.broken]\nenabled = true\n",
        )
        .unwrap();
        let rows = mcp_rows(&home, &detected(&home));
        assert_eq!(rows.len(), 2);
        let context7 = rows.iter().find(|row| row.name == "context7").unwrap();
        assert_eq!(context7.entries.len(), 2);
        assert!(matches!(
            rows.iter().find(|row| row.name == "broken").unwrap().state,
            McpState::Error
        ));
    }
}
