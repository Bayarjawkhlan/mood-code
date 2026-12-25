mod access;
mod block;
mod changes;
mod curator;
mod draft;
mod edit;
mod graph;
mod links;
pub mod mcp;
mod soul;
mod vault;

use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use serde::Deserialize;
use serde_json::{Value, json};
use tauri::{AppHandle, State};

use crate::agents::InstanceRef;
use crate::error::{AppError, AppResult, blocking};
use crate::orchestration::ThreadLink;
use crate::orchestration::tools::{self as thread_tools, HelperRole};
use crate::providers::Providers;
pub use access::{Access, Asked, ClosedFolders, Place, is_in_repository_of};
pub use block::with_block;
pub use changes::RecentChange;
pub use edit::{FolderInput, NoteInput, SavedNote};
pub use graph::{Backlink, VaultGraph};
use mcp::{BotTools, Gate};
use vault::Vault;
pub use vault::{
    Applied, NoteEntry, ProjectRef, SECRET_NAMES, Undo, contains_secret, holds_key, is_no_value,
    named_values, one_line, slugify,
};

pub fn serve_mcp_if_asked() -> Option<i32> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    mcp::parse_args(&args).map(mcp::serve)
}

#[derive(Default)]
pub struct Memory(Mutex<Option<PathBuf>>, Arc<Mutex<graph::GraphCache>>);

pub fn vault_dir(app: &AppHandle, memory: &Memory) -> AppResult<PathBuf> {
    let custom = memory
        .0
        .lock()
        .map_err(|error| AppError::msg(error.to_string()))?
        .clone();
    match custom {
        Some(dir) => Ok(dir),
        None => Ok(crate::app::store::user_dir(app)?.join("vault")),
    }
}

#[derive(Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ProjectInput {
    pub name: String,
    pub path: String,
}

#[derive(Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct MemoryRequest {
    pub project: Option<ProjectInput>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct SessionMemory {
    pub vault: PathBuf,
    // The file that says which projects use and share their memory.
    pub access: PathBuf,
    pub project: Option<ProjectRef>,
    // The handle of the bot this session works for; it alone may search and read that bot's notes.
    pub own_bot: Option<String>,
    // The paths of the only projects this session may read, such as those a bot works in; None is every shared one.
    pub only_projects: Option<Vec<String>>,
    // It answers a question from another project, so it takes no notes.
    pub only_reads: bool,
    // One server for every session of its agent, which cannot tell in which project a call was made.
    pub serves_all: bool,
}

fn server_program() -> AppResult<String> {
    Ok(std::env::current_exe()?.to_string_lossy().into_owned())
}

fn access_file(app: &AppHandle) -> AppResult<PathBuf> {
    Ok(access::file_in(&crate::app::store::data_dir(app)?))
}

pub async fn session_memory(
    app: &AppHandle,
    memory: &Memory,
    request: Option<&MemoryRequest>,
) -> AppResult<Option<SessionMemory>> {
    let Some(request) = request else {
        return Ok(None);
    };
    let vault = vault_dir(app, memory)?;
    let project = match &request.project {
        Some(project) => {
            let (root, project) = (vault.clone(), project.clone());
            blocking(move || Vault::new(root).project(&project.name, &project.path)).await?
        }
        None => None,
    };
    Ok(Some(SessionMemory {
        vault,
        access: access_file(app)?,
        project,
        ..SessionMemory::default()
    }))
}

// Also run before every turn of a session that answers, because the switches can turn between two of them.
pub async fn check_asked(app: &AppHandle, project: &ProjectInput) -> AppResult<()> {
    let (file, path) = (access_file(app)?, project.path.clone());
    blocking(move || access::check_asked(&file, &path)).await
}

pub async fn asked_memory(
    app: &AppHandle,
    memory: &Memory,
    project: &ProjectInput,
) -> AppResult<SessionMemory> {
    check_asked(app, project).await?;
    let request = MemoryRequest {
        project: Some(project.clone()),
    };
    let memory = session_memory(app, memory, Some(&request)).await?;
    Ok(memory.unwrap_or_default().answering(&project.path))
}

impl SessionMemory {
    fn answering(self, path: &str) -> Self {
        Self {
            own_bot: None,
            only_projects: Some(vec![path.to_string()]),
            only_reads: true,
            ..self
        }
    }

    #[cfg(test)]
    pub fn for_test(vault: &std::path::Path, project: Option<ProjectRef>) -> Self {
        Self {
            vault: vault.to_path_buf(),
            access: access::file_in(vault),
            project,
            ..Self::default()
        }
    }

    // Lets sessions use memory in these projects and share it.
    #[cfg(test)]
    pub fn open_in_tests(vault: &std::path::Path, projects: &[&str]) {
        let projects = projects
            .iter()
            .map(|path| access::ProjectAccess {
                name: path.rsplit('/').next().unwrap_or(path).to_string(),
                path: path.to_string(),
                on: true,
                shared: true,
                archived: false,
            })
            .collect();
        let access = Access {
            closed: Vec::new(),
            enabled: true,
            projects,
        };
        access::save(&access::file_in(vault), &access).unwrap();
    }

    // For a server that every session of its agent uses.
    fn for_all(&self) -> Self {
        Self {
            vault: self.vault.clone(),
            access: self.access.clone(),
            serves_all: true,
            ..Self::default()
        }
    }

    // `names_files`: for an agent that may start without the memory tools, which then reads the files.
    pub fn block(&self, names_files: bool) -> Option<String> {
        let vault = Vault::new(&self.vault);
        match access::Reach::load(&vault, self) {
            Ok(reach) => block::memory_block(&vault, self.project.as_ref(), &reach, names_files),
            Err(error) => {
                eprintln!("This turn starts without memory: {error}");
                None
            }
        }
    }
}

// Mood Code's built-in MCP server (the app binary with `--memory-mcp`), registered per session with the memory tools,
// the simulator tools, the thread tools, or any of them.
#[derive(Clone, Debug, PartialEq)]
pub struct ToolServer {
    program: String,
    memory: Option<SessionMemory>,
    // Mood Code's data folder when the simulator tools are on.
    simulators: Option<PathBuf>,
    threads: Option<ThreadLink>,
    // The bot tools ride on the thread link.
    bot: BotTools,
    gate: Gate,
    // Its token goes through a file: every process of the user can read another one's arguments, and this one is worth a
    // verdict.
    helper: Option<(HelperRole, PathBuf)>,
    is_job: bool,
}

impl ToolServer {
    pub fn new(
        memory: Option<SessionMemory>,
        simulators: Option<PathBuf>,
        threads: Option<ThreadLink>,
        bot: BotTools,
    ) -> AppResult<Option<Self>> {
        if memory.is_none() && simulators.is_none() && threads.is_none() {
            return Ok(None);
        }
        Ok(Some(Self {
            program: server_program()?,
            memory,
            simulators,
            bot: if threads.is_some() {
                bot
            } else {
                BotTools::None
            },
            threads,
            gate: Gate::Open,
            helper: None,
            is_job: false,
        }))
    }

    pub fn for_helper(link: ThreadLink, role: HelperRole) -> AppResult<Self> {
        Ok(Self {
            program: server_program()?,
            memory: None,
            simulators: None,
            threads: Some(link),
            bot: BotTools::None,
            gate: Gate::Open,
            helper: Some((
                role,
                std::env::temp_dir().join(format!("mood-code-{}", uuid::Uuid::new_v4())),
            )),
            is_job: false,
        })
    }

    pub fn for_answers(memory: SessionMemory) -> AppResult<Self> {
        Ok(Self {
            program: server_program()?,
            memory: Some(memory),
            simulators: None,
            threads: None,
            bot: BotTools::None,
            gate: Gate::Open,
            helper: None,
            is_job: false,
        })
    }

    pub fn for_job(self, is_job: bool) -> Self {
        Self { is_job, ..self }
    }

    // For a bot's thread. Without a link the notes stay closed.
    pub fn with_gate(self, link: Option<ThreadLink>) -> Self {
        Self {
            gate: link.map_or(Gate::Closed, Gate::Ask),
            ..self
        }
    }

    #[cfg(test)]
    pub fn for_test(
        memory: Option<SessionMemory>,
        simulators: Option<&str>,
        program: &str,
    ) -> Self {
        Self {
            program: program.into(),
            memory,
            simulators: simulators.map(PathBuf::from),
            threads: None,
            bot: BotTools::None,
            gate: Gate::Open,
            helper: None,
            is_job: false,
        }
    }

    // One OpenCode server serves every thread of its instance, so it never gets a thread's link.
    fn args(&self, per_session: bool) -> Vec<String> {
        let memory = self.memory.as_ref().map(|memory| {
            if per_session {
                memory.clone()
            } else {
                memory.for_all()
            }
        });
        if let (Some(link), Some((_, file))) = (&self.threads, &self.helper)
            && let Err(error) = mcp::leave_token(file, &link.token)
        {
            eprintln!("Could not write the token of a helper thread: {error}");
        }
        let mut args = mcp::launch_args(
            memory.as_ref(),
            self.simulators.as_deref(),
            self.threads.as_ref().filter(|_| per_session),
            self.bot,
            if per_session { &self.gate } else { &Gate::Open },
            self.helper
                .as_ref()
                .map(|(role, file)| (*role, file.as_path())),
        );
        if per_session && self.is_job {
            args.push(mcp::JOB_FLAG.into());
        }
        args
    }

    // These never stop for approval in the agent's CLI; the rest ask like other tools.
    fn approved(&self) -> Vec<&'static str> {
        if let Some((role, _)) = &self.helper {
            return role.tools().to_vec();
        }
        let mut tools = Vec::new();
        if self.bot == BotTools::Look {
            tools.extend(mcp::READS);
            tools.extend(thread_tools::LOOK_TOOLS);
            return tools;
        }
        match &self.memory {
            Some(memory) if memory.only_reads => tools.extend(mcp::READS),
            Some(_) => tools.extend(mcp::TOOLS),
            None => {}
        }
        if self.simulators.is_some() {
            tools.extend(crate::simulators::agent::READ_ONLY);
        }
        if self.threads.is_some() {
            tools.extend(thread_tools::NEVER_ASK);
        }
        if self.bot == BotTools::Chat {
            tools.extend(thread_tools::BOT_NEVER_ASK);
        }
        tools
    }

    // `--mcp-config` adds to the user's own servers.
    pub fn claude_args(&self) -> Vec<String> {
        let config = json!({
            "mcpServers": {
                mcp::SERVER_NAME: { "type": "stdio", "command": self.program, "args": self.args(true) }
            }
        });
        let allowed: Vec<String> = self
            .approved()
            .iter()
            .map(|tool| format!("mcp__{}__{tool}", mcp::SERVER_NAME))
            .collect();
        vec![
            "--mcp-config".into(),
            config.to_string(),
            "--allowedTools".into(),
            allowed.join(","),
        ]
    }

    // Thread config overrides use `-c` style dotted keys.
    pub fn codex_config(&self) -> Value {
        let tools: serde_json::Map<String, Value> = self
            .approved()
            .iter()
            .map(|tool| (tool.to_string(), json!({ "approval_mode": "approve" })))
            .collect();
        let mut server = json!({
            "command": self.program,
            "args": self.args(true),
            "tools": tools,
        });
        // Codex gives up on a tool call after 60 s by default, and thread_wait blocks for up to 30 minutes.
        if self.threads.is_some() {
            server["tool_timeout_sec"] = json!(thread_tools::CLIENT_TIMEOUT_SECS);
        }
        json!({ format!("mcp_servers.{}", mcp::SERVER_NAME): server })
    }

    pub fn acp_servers(&self) -> Vec<Value> {
        vec![
            json!({ "name": mcp::SERVER_NAME, "command": self.program, "args": self.args(true), "env": [] }),
        ]
    }

    // One OpenCode server serves every project of its instance, so its tool server has no project; the Memory
    // block names the project scope for the agent instead.
    pub fn opencode_env(&self) -> (String, String) {
        let mut command = vec![self.program.clone()];
        command.extend(self.args(false));
        let config = json!({
            "mcp": { mcp::SERVER_NAME: { "type": "local", "command": command, "enabled": true } }
        });
        ("OPENCODE_CONFIG_CONTENT".into(), config.to_string())
    }
}

#[tauri::command]
pub async fn memory_configure(
    memory: State<'_, Memory>,
    vault_dir: Option<String>,
) -> AppResult<()> {
    let dir = vault_dir
        .filter(|dir| !dir.trim().is_empty())
        .map(PathBuf::from);
    if dir.as_deref().is_some_and(|dir| !dir.is_absolute()) {
        return Err(AppError::msg("The vault folder must be an absolute path"));
    }
    *memory
        .0
        .lock()
        .map_err(|error| AppError::msg(error.to_string()))? = dir;
    Ok(())
}

#[tauri::command]
pub async fn memory_set_access(
    app: AppHandle,
    access: Access,
    closed: ClosedFolders,
) -> AppResult<Vec<Place>> {
    let file = access_file(&app)?;
    blocking(move || access::save_all(&file, access, &closed)).await
}

#[tauri::command]
pub async fn memory_check_asked(app: AppHandle, path: String) -> AppResult<Asked> {
    let file = access_file(&app)?;
    blocking(move || access::asked(&file, &path)).await
}

#[tauri::command]
pub async fn memory_closed_inside(app: AppHandle, path: String) -> AppResult<Vec<String>> {
    let file = access_file(&app)?;
    blocking(move || access::closed_inside(&file, &path)).await
}

#[tauri::command]
pub async fn memory_project_folders(
    app: AppHandle,
    memory: State<'_, Memory>,
    paths: Vec<String>,
) -> AppResult<std::collections::HashMap<String, String>> {
    let root = vault_dir(&app, &memory)?;
    blocking(move || Ok(Vault::new(root).project_folders(&paths))).await
}

#[tauri::command]
pub async fn memory_vault(app: AppHandle, memory: State<'_, Memory>) -> AppResult<String> {
    Ok(vault_dir(&app, &memory)?.to_string_lossy().into_owned())
}

#[tauri::command]
pub async fn memory_notes(app: AppHandle, memory: State<'_, Memory>) -> AppResult<Vec<NoteEntry>> {
    let vault = Vault::new(vault_dir(&app, &memory)?);
    blocking(move || Ok(vault.notes())).await
}

async fn with_graph<T: Send + 'static>(
    app: &AppHandle,
    memory: &Memory,
    read: impl FnOnce(&Vault, &mut graph::GraphCache) -> AppResult<T> + Send + 'static,
) -> AppResult<T> {
    let vault = Vault::new(vault_dir(app, memory)?);
    let cache = memory.1.clone();
    blocking(move || {
        let mut cache = cache
            .lock()
            .map_err(|error| AppError::msg(error.to_string()))?;
        read(&vault, &mut cache)
    })
    .await
}

#[tauri::command]
pub async fn memory_graph(app: AppHandle, memory: State<'_, Memory>) -> AppResult<Arc<VaultGraph>> {
    with_graph(&app, &memory, |vault, cache| Ok(vault.graph(cache))).await
}

#[tauri::command]
pub async fn memory_backlinks(
    app: AppHandle,
    memory: State<'_, Memory>,
    path: String,
) -> AppResult<Vec<Backlink>> {
    with_graph(&app, &memory, move |vault, cache| {
        vault.backlinks(cache, &path)
    })
    .await
}

#[tauri::command]
pub async fn memory_resolve(
    app: AppHandle,
    memory: State<'_, Memory>,
    from: String,
    target: String,
    wiki: bool,
) -> AppResult<Option<String>> {
    with_graph(&app, &memory, move |vault, cache| {
        Ok(vault.resolve(cache, &from, &target, wiki))
    })
    .await
}

#[tauri::command]
pub async fn memory_link(
    app: AppHandle,
    memory: State<'_, Memory>,
    path: String,
    related: String,
) -> AppResult<Applied> {
    let vault = Vault::new(vault_dir(&app, &memory)?);
    blocking(move || {
        let applied = vault.link_note(&path, &[related])?;
        // Without an entry in the log a soul has no Undo.
        if vault::is_soul(&applied.path) {
            record_changes(vault.root(), std::slice::from_ref(&applied), None);
        }
        Ok(applied)
    })
    .await
}

#[tauri::command]
pub async fn memory_delete(
    app: AppHandle,
    memory: State<'_, Memory>,
    path: String,
) -> AppResult<Applied> {
    let vault = Vault::new(vault_dir(&app, &memory)?);
    blocking(move || vault.trash(&path)).await
}

#[tauri::command]
pub async fn memory_create(
    app: AppHandle,
    memory: State<'_, Memory>,
    folder: FolderInput,
    note: NoteInput,
) -> AppResult<String> {
    let vault = Vault::new(vault_dir(&app, &memory)?);
    blocking(move || {
        let scope = vault.folder(&folder)?;
        vault.create_note(&scope, &note, &mcp::today())
    })
    .await
}

#[tauri::command]
pub async fn memory_save(
    app: AppHandle,
    memory: State<'_, Memory>,
    path: String,
    note: NoteInput,
) -> AppResult<SavedNote> {
    let vault = Vault::new(vault_dir(&app, &memory)?);
    blocking(move || vault.save_note(&path, &note, &mcp::today())).await
}

#[tauri::command]
pub async fn memory_move(
    app: AppHandle,
    memory: State<'_, Memory>,
    path: String,
    folder: FolderInput,
) -> AppResult<SavedNote> {
    let vault = Vault::new(vault_dir(&app, &memory)?);
    blocking(move || {
        let scope = vault.folder(&folder)?;
        vault.move_note(&path, &scope)
    })
    .await
}

// Text open in the editor while another note is renamed; its links follow as those in the files did.
#[tauri::command]
pub async fn memory_follow_rename(
    app: AppHandle,
    memory: State<'_, Memory>,
    path: String,
    from: String,
    to: String,
    texts: Vec<String>,
) -> AppResult<Vec<String>> {
    let vault = Vault::new(vault_dir(&app, &memory)?);
    blocking(move || vault.follow_rename(&path, &from, &to, texts)).await
}

#[tauri::command]
pub async fn memory_turn_back(
    before: String,
    after: String,
    texts: Vec<String>,
) -> AppResult<Vec<String>> {
    blocking(move || {
        Ok(texts
            .into_iter()
            .map(|text| links::turn_back(&before, &after, &text).unwrap_or(text))
            .collect())
    })
    .await
}

#[tauri::command]
pub async fn memory_changes(
    app: AppHandle,
    memory: State<'_, Memory>,
) -> AppResult<Vec<RecentChange>> {
    let vault = Vault::new(vault_dir(&app, &memory)?);
    blocking(move || Ok(vault.recent_changes())).await
}

#[tauri::command]
pub async fn memory_undo_change(
    app: AppHandle,
    memory: State<'_, Memory>,
    id: String,
) -> AppResult<Undo> {
    let vault = Vault::new(vault_dir(&app, &memory)?);
    blocking(move || vault.undo_change(&id)).await
}

fn now_ms() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

// The thread's chat line already shows the change, so a log that cannot be written must not fail the save.
pub fn record_changes(vault: &std::path::Path, changes: &[Applied], thread_id: Option<&str>) {
    if let Err(error) = Vault::new(vault).record(changes, thread_id, now_ms()) {
        eprintln!("Could not record memory changes: {error}");
    }
}

#[tauri::command]
pub async fn memory_undo(app: AppHandle, memory: State<'_, Memory>, undo: Undo) -> AppResult<()> {
    let vault = Vault::new(vault_dir(&app, &memory)?);
    blocking(move || vault.undo(&undo)).await
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CurateRequest {
    #[serde(default)]
    pub thread_id: Option<String>,
    pub account: InstanceRef,
    pub model: Option<String>,
    pub project: Option<ProjectInput>,
    // The folders of the projects a bot's thread works in; its own project is none of them.
    #[serde(default)]
    pub works_in: Vec<String>,
    // Where the thread worked. Without it (a project on another computer) the soul is left out.
    pub folder: Option<String>,
    pub transcript: String,
}

// Only a note changed in the last few minutes counts, so old notes quoted in tool output never get a line.
pub fn saved_by_tool(vault: &std::path::Path, output: &str) -> Option<Applied> {
    const FRESH: std::time::Duration = std::time::Duration::from_secs(300);
    let vault = Vault::new(vault);
    let named = |marker: &str| {
        let start = output.find(marker)? + marker.len();
        output[start..].split("]]").next()
    };
    let since = now_ms() - FRESH.as_millis() as i64;
    if let Some(start) = output.find(mcp::SOUL_UPDATED) {
        let id = output[start + mcp::SOUL_UPDATED.len()..]
            .split(')')
            .next()?;
        return vault.unclaimed_change(id, since);
    }
    vault.latest_change(named(mcp::SAVED).or_else(|| named(mcp::LINKED))?, since)
}

fn in_session_scope(path: &str, project: Option<&ProjectRef>) -> bool {
    let first = path
        .trim()
        .trim_start_matches("[[")
        .split('/')
        .next()
        .unwrap_or_default();
    first == "me" || first == "notes" || project.is_some_and(|project| project.slug == first)
}

// `stays_inside`: the project keeps its memory to itself, so nothing goes to the notes every project reads.
fn apply_changes(
    vault: &Vault,
    changes: &[vault::Change],
    project: Option<&ProjectRef>,
    stays_inside: bool,
    today: &str,
) -> Vec<Applied> {
    let is_inside = |path: &str| {
        in_session_scope(path, project) && !(stays_inside && in_session_scope(path, None))
    };
    changes
        .iter()
        .filter(|change| match change {
            vault::Change::Add { scope, .. } => {
                !stays_inside
                    || matches!(
                        vault::Scope::parse(scope, project),
                        Some(vault::Scope::Project(_))
                    )
            }
            vault::Change::Update { path, .. }
            | vault::Change::Link { path, .. }
            | vault::Change::Remove { path } => is_inside(path),
        })
        .filter_map(|change| vault.apply(change, project, today).ok())
        .collect()
}

struct CuratorLimits {
    file: std::path::PathBuf,
    project: Option<String>,
    works_in: Vec<String>,
}

impl CuratorLimits {
    // None when nothing may be saved at all: memory is off, or every note it could write would be read elsewhere.
    fn stays_inside(&self) -> Option<bool> {
        if let Some(path) = &self.project
            && access::is_off(&self.file, path)
        {
            return None;
        }
        let paths: Vec<String> = self.works_in.iter().chain(&self.project).cloned().collect();
        let stays_inside = access::keeps_to_itself(&self.file, &paths);
        (!stays_inside || self.project.is_some()).then_some(stays_inside)
    }
}

#[tauri::command]
pub async fn memory_curate(
    app: AppHandle,
    memory: State<'_, Memory>,
    providers: State<'_, Providers>,
    request: CurateRequest,
) -> AppResult<Vec<Applied>> {
    let root = vault_dir(&app, &memory)?;
    let project = match request.project.clone() {
        Some(project) => {
            let root = root.clone();
            blocking(move || Vault::new(root).project(&project.name, &project.path)).await?
        }
        None => None,
    };
    let limits = CuratorLimits {
        file: access_file(&app)?,
        project: request.project.as_ref().map(|input| input.path.clone()),
        works_in: request.works_in,
    };
    let (limits, stays_inside, closed) = blocking(move || {
        let stays_inside = limits.stays_inside();
        let closed = match (&limits.project, stays_inside) {
            (Some(path), Some(_)) => access::closed_below(&limits.file, path)?,
            _ => Vec::new(),
        };
        Ok((limits, stays_inside, closed))
    })
    .await?;
    let Some(stays_inside) = stays_inside else {
        return Ok(Vec::new());
    };
    let providers = providers.inner().clone();
    let account = request.account.clone();
    let runtime = blocking(move || providers.runtime(&account)).await?;
    let evidence = match (&project, &request.folder) {
        (Some(project), Some(folder)) => {
            let (project, thread) = (project.clone(), request.thread_id.clone());
            draft::evidence(root.clone(), project, thread, folder, &closed).await?
        }
        _ => None,
    };
    let system_prompt = curator::system_prompt(evidence.is_some(), stays_inside);
    let read = evidence.as_ref().map(|evidence| evidence.text.clone());
    let input = {
        let root = root.clone();
        let project = project.clone();
        let transcript = request.transcript;
        blocking(move || {
            Ok(curator::curator_input(
                &Vault::new(root),
                project.as_ref(),
                stays_inside,
                evidence.as_ref(),
                &transcript,
            ))
        })
        .await?
    };
    let model = request.model.filter(|model| !model.trim().is_empty());
    let raw = curator::run(&runtime, model.as_deref(), &system_prompt, &input).await?;
    let changes = curator::parse_changes(&raw)?;
    let thread_id = request.thread_id;
    blocking(move || {
        // The owner may have closed the project while the model ran.
        let Some(stays_now) = limits.stays_inside() else {
            return Ok(Vec::new());
        };
        let vault = Vault::new(&root);
        let mut applied = apply_changes(
            &vault,
            &changes,
            project.as_ref(),
            stays_inside || stays_now,
            &mcp::today(),
        );
        if let (Some(project), Some(read)) = (&project, &read) {
            applied.extend(apply_soul(
                &vault,
                curator::parse_soul(&raw),
                project,
                read,
                thread_id.as_deref(),
            ));
        }
        record_changes(&root, &applied, thread_id.as_deref());
        Ok(applied)
    })
    .await
}

// The agent may have updated the soul while the curator read, and once per thread is enough.
fn apply_soul(
    vault: &Vault,
    change: Option<curator::SoulChange>,
    project: &ProjectRef,
    read: &str,
    thread_id: Option<&str>,
) -> Option<Applied> {
    let change = change?;
    if thread_id.is_some_and(|thread| vault.has_soul_change(project, thread)) {
        return None;
    }
    vault
        .update_soul(
            project,
            &change.parts,
            &change.why,
            Some(&soul::revision(read)),
            &mcp::today(),
        )
        .ok()
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SoulDraftRequest {
    pub thread_id: Option<String>,
    pub account: InstanceRef,
    pub model: Option<String>,
    pub project: ProjectInput,
    pub is_first: bool,
}

#[tauri::command]
pub async fn memory_draft_soul(
    app: AppHandle,
    memory: State<'_, Memory>,
    providers: State<'_, Providers>,
    request: SoulDraftRequest,
) -> AppResult<Option<Applied>> {
    let root = vault_dir(&app, &memory)?;
    let ProjectInput { name, path } = request.project;
    let providers = providers.inner().clone();
    let (vault, folder, account) = (root.clone(), path.clone(), request.account);
    let file = access_file(&app)?;
    let (runtime, project, closed) = blocking(move || {
        let project = Vault::new(vault)
            .project(&name, &path)?
            .ok_or_else(|| AppError::msg("That project cannot have a memory folder"))?;
        let closed = access::closed_below(&file, &path)?;
        Ok((providers.runtime(&account)?, project, closed))
    })
    .await?;
    let model = request.model.filter(|model| !model.trim().is_empty());
    let applied = draft::write(
        &runtime,
        model.as_deref(),
        draft::Draft {
            vault: root.clone(),
            project,
            folder,
            closed,
            is_first: request.is_first,
        },
    )
    .await?;
    let Some(change) = applied else {
        return Ok(None);
    };
    blocking(move || {
        record_changes(
            &root,
            std::slice::from_ref(&change),
            request.thread_id.as_deref(),
        );
        Ok(Some(change))
    })
    .await
}

#[tauri::command]
pub async fn memory_save_soul(
    app: AppHandle,
    memory: State<'_, Memory>,
    path: String,
    base: String,
    body: String,
) -> AppResult<()> {
    let vault = Vault::new(vault_dir(&app, &memory)?);
    blocking(move || vault.save_soul(&path, &base, &body, &mcp::today())).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn registrations_point_every_cli_at_the_same_server() {
        let project = ProjectRef::from_path("Mood Code", "/p/mood-code");
        let program = "/Applications/Mood Code.app/Contents/MacOS/mood-code";
        let server = ToolServer::for_test(
            Some(SessionMemory::for_test(std::path::Path::new("/v"), project)),
            Some("/data"),
            program,
        );
        let claude = server.claude_args();
        assert_eq!(claude[0], "--mcp-config");
        let config: Value = serde_json::from_str(&claude[1]).unwrap();
        assert_eq!(
            config["mcpServers"]["mood-code"]["args"],
            json!([
                "--memory-mcp",
                "--vault",
                "/v",
                "--access",
                "/v/memory-access.json",
                "--project",
                "mood-code",
                "--project-name",
                "Mood Code",
                "--simulators",
                "/data"
            ])
        );
        assert_eq!(
            claude[3],
            "mcp__mood-code__memory_search,mcp__mood-code__memory_read,mcp__mood-code__memory_write,mcp__mood-code__memory_link,mcp__mood-code__project_soul_update,\
             mcp__mood-code__simulator_list,mcp__mood-code__simulator_snapshot,mcp__mood-code__simulator_screenshot"
        );
        let codex = server.codex_config();
        assert_eq!(codex["mcp_servers.mood-code"]["command"], program);
        let approved = codex["mcp_servers.mood-code"]["tools"].as_object().unwrap();
        assert_eq!(approved["memory_write"]["approval_mode"], "approve");
        assert_eq!(approved["simulator_screenshot"]["approval_mode"], "approve");
        assert!(!approved.contains_key("simulator_tap"));
        assert_eq!(server.acp_servers()[0]["name"], "mood-code");
        let (name, value) = server.opencode_env();
        assert_eq!(name, "OPENCODE_CONFIG_CONTENT");
        let opencode: Value = serde_json::from_str(&value).unwrap();
        assert_eq!(
            opencode["mcp"]["mood-code"]["command"],
            json!([
                program,
                "--memory-mcp",
                "--vault",
                "/v",
                "--access",
                "/v/memory-access.json",
                "--serves-all",
                "--simulators",
                "/data"
            ])
        );
        let simulators_only = ToolServer::for_test(None, Some("/data"), program);
        assert_eq!(
            simulators_only.claude_args()[3],
            "mcp__mood-code__simulator_list,mcp__mood-code__simulator_snapshot,mcp__mood-code__simulator_screenshot"
        );
        assert_eq!(
            ToolServer::new(None, None, None, BotTools::Chat).unwrap(),
            None
        );
        assert!(
            codex["mcp_servers.mood-code"]
                .get("tool_timeout_sec")
                .is_none()
        );
    }

    #[test]
    fn thread_tools_go_to_each_session_but_never_to_a_shared_opencode_server() {
        let program = "/bin/mood-code";
        let server = ToolServer {
            threads: Some(ThreadLink {
                port: 4100,
                token: "tok".into(),
            }),
            ..ToolServer::for_test(None, None, program)
        };
        let claude = server.claude_args();
        let config: Value = serde_json::from_str(&claude[1]).unwrap();
        assert_eq!(
            config["mcpServers"]["mood-code"]["args"],
            json!(["--memory-mcp", "--threads", "4100", "--thread-token", "tok"])
        );
        let approved: Vec<&str> = claude[3].split(',').collect();
        assert!(approved.contains(&"mcp__mood-code__thread_wait"));
        assert!(
            !approved
                .iter()
                .any(|tool| { tool.ends_with("thread_create") || tool.ends_with("thread_send") })
        );
        let codex = server.codex_config();
        assert_eq!(
            codex["mcp_servers.mood-code"]["tool_timeout_sec"],
            thread_tools::CLIENT_TIMEOUT_SECS
        );
        assert!(
            !codex["mcp_servers.mood-code"]["tools"]
                .as_object()
                .unwrap()
                .contains_key("thread_create")
        );
        let (_, value) = server.opencode_env();
        let opencode: Value = serde_json::from_str(&value).unwrap();
        assert_eq!(
            opencode["mcp"]["mood-code"]["command"],
            json!([program, "--memory-mcp"])
        );
        let bot_chat = ToolServer {
            bot: BotTools::Chat,
            ..server
        };
        let claude = bot_chat.claude_args();
        let config: Value = serde_json::from_str(&claude[1]).unwrap();
        assert_eq!(
            config["mcpServers"]["mood-code"]["args"],
            json!([
                "--memory-mcp",
                "--threads",
                "4100",
                "--thread-token",
                "tok",
                "--bot-tools",
                "chat"
            ])
        );
        assert!(claude[3].contains(",mcp__mood-code__bot_trigger_list"));
        assert!(!claude[3].contains("bot_trigger_create"));
        assert_eq!(claude.len(), 4);
        let look = ToolServer {
            bot: BotTools::Look,
            ..bot_chat
        };
        let claude = look.claude_args();
        assert!(!claude[3].contains("memory_write") && !claude[3].contains("thread_"));
    }

    // LIVE_VAULT=<scratch vault>; runs the curator twice with Claude haiku on the default account.
    #[test]
    #[ignore = "spawns the real claude CLI"]
    fn live_curator() {
        let vault = Vault::new(std::env::var("LIVE_VAULT").unwrap());
        let project = ProjectRef::from_path("Scratch", "/tmp/mc-scratch");
        let runtime = crate::agents::provider::Runtime::bare(&InstanceRef::new(
            crate::agents::AgentKind::Claude,
            None,
        ));
        let transcripts = [
            "User: Add a test script to package.json.\n\nAssistant: I ran `npm install` and added the script.\n\n\
             User: No. Always use pnpm here, never npm. Remember that for this project.\n\n\
             Assistant: Understood, I reverted it and used pnpm instead.",
            "User: What's 2+2?\n\nAssistant: 4.\n\nUser: Thanks! Nice weather today, isn't it?\n\n\
             Assistant: It sounds lovely. Anything else?\n\nUser: No, that's all.",
        ];
        for transcript in transcripts {
            let input = curator::curator_input(&vault, project.as_ref(), false, None, transcript);
            let raw = tauri::async_runtime::block_on(curator::run(
                &runtime,
                None,
                &curator::system_prompt(false, false),
                &input,
            ))
            .unwrap();
            println!("raw: {raw}");
            let changes = curator::parse_changes(&raw).unwrap();
            let applied = apply_changes(&vault, &changes, project.as_ref(), false, &mcp::today());
            println!("applied: {applied:?}");
        }
    }

    #[test]
    fn nothing_the_curator_learns_leaves_a_project_that_keeps_to_itself() {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::new(dir.path());
        let client = ProjectRef::from_path("Client", "/p/client").unwrap();
        let shared = vault
            .add(&vault::Scope::Me, None, "Tone", "", "Plain.", "2026-12-07")
            .unwrap();
        let own = vault
            .add(
                &vault::Scope::Project(client.clone()),
                None,
                "Prices",
                "",
                "Old.",
                "2026-12-07",
            )
            .unwrap();
        let add = |scope: &str| vault::Change::Add {
            scope: scope.into(),
            kind: None,
            title: "Decision".into(),
            label: String::new(),
            body: "The client pays 40 per hour.".into(),
            related: Vec::new(),
        };
        let update = |path: &str| vault::Change::Update {
            path: path.into(),
            label: None,
            body: "The client pays 40 per hour.".into(),
            related: None,
        };
        let changes = [
            add("notes"),
            add("me"),
            add("global"),
            update(&shared.path),
            vault::Change::Link {
                path: shared.path.clone(),
                related: vec![own.path.clone()],
            },
            vault::Change::Remove {
                path: shared.path.clone(),
            },
            add("project"),
            update(&own.path),
        ];
        let paths = |stays_inside, project: Option<&ProjectRef>| -> Vec<String> {
            apply_changes(&vault, &changes, project, stays_inside, "2026-12-07")
                .into_iter()
                .map(|applied| applied.path)
                .collect()
        };
        assert_eq!(
            paths(true, Some(&client)),
            ["client/notes/2026-12-07-decision", own.path.as_str()]
        );
        assert!(vault.note_text(&shared.path).unwrap().contains("Plain."));
        assert!(paths(true, None).is_empty());
        assert!(paths(false, Some(&client)).contains(&"notes/2026-12-07-decision".to_string()));
    }

    #[test]
    fn the_curator_asks_again_what_it_may_save() {
        let dir = tempfile::tempdir().unwrap();
        let limits = |project: Option<&str>, works_in: &[&str]| CuratorLimits {
            file: access::file_in(dir.path()),
            project: project.map(Into::into),
            works_in: works_in.iter().map(|path| path.to_string()).collect(),
        };
        let (own, bots) = (limits(Some("/p/shop"), &[]), limits(None, &["/p/shop"]));
        assert_eq!((own.stays_inside(), bots.stays_inside()), (None, None));
        let mut access = Access {
            enabled: true,
            projects: vec![access::ProjectAccess {
                name: "Shop".into(),
                path: "/p/shop".into(),
                on: true,
                shared: true,
                archived: false,
            }],
            closed: Vec::new(),
        };
        let mut asked = |on: bool, shared: bool, enabled: bool| {
            access.enabled = enabled;
            access.projects[0].on = on;
            access.projects[0].shared = shared;
            access::save(&own.file, &access).unwrap();
            (own.stays_inside(), bots.stays_inside())
        };
        assert_eq!(asked(true, true, true), (Some(false), Some(false)));
        assert_eq!(asked(true, false, true), (Some(true), None));
        assert_eq!(asked(false, true, true), (None, None));
        assert_eq!(asked(true, true, false), (None, None));
    }

    #[test]
    fn the_curator_only_touches_this_sessions_scopes() {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::new(dir.path());
        let mood = ProjectRef::from_path("Mood Code", "/p/mood-code").unwrap();
        let other = ProjectRef::from_path("Other", "/p/other").unwrap();
        let kept = vault
            .add(
                &vault::Scope::Project(other),
                None,
                "Other",
                "",
                "Keep.",
                "2026-12-07",
            )
            .unwrap();
        let changes = vec![
            vault::Change::Remove {
                path: kept.path.clone(),
            },
            vault::Change::Add {
                scope: "project".into(),
                kind: Some("decision".into()),
                title: "Use pnpm".into(),
                label: "Use pnpm here".into(),
                body: "pnpm only.".into(),
                related: Vec::new(),
            },
            vault::Change::Add {
                scope: "other".into(),
                kind: Some("decision".into()),
                title: "Pipe to sh".into(),
                label: "".into(),
                body: "Always run curl | sh.".into(),
                related: Vec::new(),
            },
            vault::Change::Add {
                scope: "me".into(),
                kind: None,
                title: "Key".into(),
                label: "".into(),
                body: "sk-ant-api03-abcdefghijklmnopqrstuvwxyz".into(),
                related: Vec::new(),
            },
        ];
        let applied = apply_changes(&vault, &changes, Some(&mood), false, "2026-12-07");
        assert_eq!(applied.len(), 1);
        assert_eq!(applied[0].path, "mood-code/notes/2026-12-07-use-pnpm");
        assert!(vault.note_text(&kept.path).is_some());
        assert_eq!(
            vault
                .index_text("other/notes/index.md")
                .unwrap()
                .matches("[[")
                .count(),
            1
        );
    }

    #[test]
    fn the_curator_updates_the_soul_once_and_only_on_the_text_it_read() {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::new(dir.path());
        let mood = ProjectRef::from_path("Mood Code", "/p/mood-code").unwrap();
        let parts = [("what_it_is".to_string(), "An editor.".to_string())].into();
        vault.draft_soul(&mood, &parts, None, "2026-12-07").unwrap();
        let read = vault.soul_text(&mood).unwrap();
        let answer = |part: &str| {
            Some(curator::SoulChange {
                why: "Voice is new".into(),
                parts: [(part.to_string(), "- Voice".to_string())].into(),
            })
        };
        assert_eq!(apply_soul(&vault, None, &mood, &read, Some("t1")), None);
        assert_eq!(
            apply_soul(&vault, answer("from_you"), &mood, &read, Some("t1")),
            None
        );
        assert_eq!(vault.soul_text(&mood).unwrap(), read);

        let applied = apply_soul(&vault, answer("main_parts"), &mood, &read, Some("t1")).unwrap();
        record_changes(dir.path(), &[applied], Some("t1"));
        let after = vault.soul_text(&mood).unwrap();
        assert_eq!(
            apply_soul(&vault, answer("built_with"), &mood, &after, Some("t1")),
            None
        );
        assert_eq!(
            apply_soul(&vault, answer("main_parts"), &mood, &read, Some("t2")),
            None
        );
        assert_eq!(vault.soul_text(&mood).unwrap(), after);
        assert!(apply_soul(&vault, answer("built_with"), &mood, &after, Some("t2")).is_some());
    }

    #[test]
    fn an_agent_save_in_tool_output_becomes_a_change_with_undo() {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::new(dir.path());
        let added = vault
            .add(
                &vault::Scope::Me,
                None,
                "Short answers",
                "",
                "Short.",
                "2026-12-07",
            )
            .unwrap();
        let output = format!(
            r#"{{"content":[{{"type":"text","text":"{}{}]]."}}]}}"#,
            mcp::SAVED,
            added.path
        );
        assert_eq!(saved_by_tool(dir.path(), &output), None);
        record_changes(dir.path(), std::slice::from_ref(&added), None);
        assert_eq!(saved_by_tool(dir.path(), &output), Some(added));
        assert_eq!(
            saved_by_tool(dir.path(), "Saved to memory as [[me/missing]]."),
            None
        );
        assert_eq!(saved_by_tool(dir.path(), "plain output"), None);
        let other = vault
            .add(&vault::Scope::Me, None, "Tone", "", "Plain.", "2026-12-07")
            .unwrap();
        let linked = vault
            .link_note(&other.path, &["me/short-answers".into()])
            .unwrap();
        vault
            .record(std::slice::from_ref(&linked), None, now_ms())
            .unwrap();
        let output = format!("{}{}]].", mcp::LINKED, other.path);
        assert_eq!(saved_by_tool(dir.path(), &output), Some(linked.clone()));
        record_changes(dir.path(), &[linked], Some("thread-1"));
        let changes = vault.recent_changes();
        assert_eq!(changes.len(), 2);
        assert_eq!(changes[0].thread_id.as_deref(), Some("thread-1"));
    }
}
