mod block;
mod curator;
pub mod mcp;
mod vault;

use std::path::PathBuf;
use std::sync::Mutex;

use serde::Deserialize;
use serde_json::{Value, json};
use tauri::{AppHandle, State};

use crate::agents::InstanceRef;
use crate::error::{AppError, AppResult, blocking};
use crate::providers::Providers;
pub use block::with_block;
use vault::Vault;
pub use vault::{Applied, NoteEntry, ProjectRef, Undo, contains_secret};

pub fn serve_mcp_if_asked() -> Option<i32> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    mcp::parse_args(&args).map(mcp::serve)
}

#[derive(Default)]
pub struct Memory(Mutex<Option<PathBuf>>);

fn vault_dir(app: &AppHandle, memory: &Memory) -> AppResult<PathBuf> {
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

#[derive(Clone, Debug, PartialEq)]
pub struct SessionMemory {
    pub vault: PathBuf,
    pub project: Option<ProjectRef>,
    program: String,
}

fn server_program() -> AppResult<String> {
    Ok(std::env::current_exe()?.to_string_lossy().into_owned())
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
        project,
        program: server_program()?,
    }))
}

impl SessionMemory {
    #[cfg(test)]
    pub fn for_test(vault: &std::path::Path, project: Option<ProjectRef>, program: &str) -> Self {
        Self {
            vault: vault.to_path_buf(),
            project,
            program: program.into(),
        }
    }

    fn args(&self) -> Vec<String> {
        mcp::launch_args(&self.vault, self.project.as_ref())
    }

    pub fn block(&self) -> Option<String> {
        block::memory_block(&Vault::new(&self.vault), self.project.as_ref())
    }

    // `--mcp-config` adds to the user's own servers; the vault tools are allowed so they never stop for approval.
    pub fn claude_args(&self) -> Vec<String> {
        let config = json!({
            "mcpServers": {
                mcp::SERVER_NAME: { "type": "stdio", "command": self.program, "args": self.args() }
            }
        });
        let allowed: Vec<String> = mcp::TOOLS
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
        json!({
            format!("mcp_servers.{}", mcp::SERVER_NAME): {
                "command": self.program,
                "args": self.args(),
                "default_tools_approval_mode": "approve",
            }
        })
    }

    pub fn acp_servers(&self) -> Vec<Value> {
        vec![
            json!({ "name": mcp::SERVER_NAME, "command": self.program, "args": self.args(), "env": [] }),
        ]
    }

    // One OpenCode server serves every project of its instance, so its memory server has no project; the Memory
    // block names the project scope for the agent instead.
    pub fn opencode_env(&self) -> (String, String) {
        let mut command = vec![self.program.clone()];
        command.extend(mcp::launch_args(&self.vault, None));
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

#[tauri::command]
pub async fn memory_delete(
    app: AppHandle,
    memory: State<'_, Memory>,
    path: String,
) -> AppResult<Applied> {
    let vault = Vault::new(vault_dir(&app, &memory)?);
    blocking(move || vault.remove(&path)).await
}

#[tauri::command]
pub async fn memory_undo(app: AppHandle, memory: State<'_, Memory>, undo: Undo) -> AppResult<()> {
    let vault = Vault::new(vault_dir(&app, &memory)?);
    blocking(move || vault.undo(&undo)).await
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CurateRequest {
    pub account: InstanceRef,
    pub model: Option<String>,
    pub project: Option<ProjectInput>,
    pub transcript: String,
}

// Only a note added in the last few minutes counts, so old notes quoted in tool output never get a line.
pub fn saved_by_tool(vault: &std::path::Path, output: &str) -> Option<Applied> {
    let start = output.find(mcp::SAVED)? + mcp::SAVED.len();
    let path = output[start..].split("]]").next()?;
    Vault::new(vault).fresh_addition(path, std::time::Duration::from_secs(300))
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

fn apply_changes(
    vault: &Vault,
    changes: &[vault::Change],
    project: Option<&ProjectRef>,
    today: &str,
) -> Vec<Applied> {
    changes
        .iter()
        .filter(|change| match change {
            vault::Change::Add { .. } => true,
            vault::Change::Update { path, .. } | vault::Change::Remove { path } => {
                in_session_scope(path, project)
            }
        })
        .filter_map(|change| vault.apply(change, project, today).ok())
        .collect()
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
    let providers = providers.inner().clone();
    let account = request.account.clone();
    let runtime = blocking(move || providers.runtime(&account)).await?;
    let input = {
        let root = root.clone();
        let project = project.clone();
        let transcript = request.transcript;
        blocking(move || {
            Ok(curator::curator_input(
                &Vault::new(root),
                project.as_ref(),
                &transcript,
            ))
        })
        .await?
    };
    let model = request.model.filter(|model| !model.trim().is_empty());
    let raw = curator::run(&runtime, model.as_deref(), &input).await?;
    let changes = curator::parse_changes(&raw)?;
    blocking(move || {
        Ok(apply_changes(
            &Vault::new(root),
            &changes,
            project.as_ref(),
            &mcp::today(),
        ))
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn registrations_point_every_cli_at_the_same_server() {
        let project = ProjectRef::from_path("Mood Code", "/p/mood-code");
        let memory = SessionMemory::for_test(
            std::path::Path::new("/v"),
            project,
            "/Applications/Mood Code.app/Contents/MacOS/mood-code",
        );
        let claude = memory.claude_args();
        assert_eq!(claude[0], "--mcp-config");
        let config: Value = serde_json::from_str(&claude[1]).unwrap();
        assert_eq!(
            config["mcpServers"]["mood-memory"]["args"],
            json!([
                "--memory-mcp",
                "--vault",
                "/v",
                "--project",
                "mood-code",
                "--project-name",
                "Mood Code"
            ])
        );
        assert_eq!(
            claude[3],
            "mcp__mood-memory__memory_search,mcp__mood-memory__memory_read,mcp__mood-memory__memory_write"
        );
        let codex = memory.codex_config();
        assert_eq!(
            codex["mcp_servers.mood-memory"]["command"],
            "/Applications/Mood Code.app/Contents/MacOS/mood-code"
        );
        assert_eq!(memory.acp_servers()[0]["name"], "mood-memory");
        let (name, value) = memory.opencode_env();
        assert_eq!(name, "OPENCODE_CONFIG_CONTENT");
        let opencode: Value = serde_json::from_str(&value).unwrap();
        assert_eq!(
            opencode["mcp"]["mood-memory"]["command"],
            json!([
                "/Applications/Mood Code.app/Contents/MacOS/mood-code",
                "--memory-mcp",
                "--vault",
                "/v"
            ])
        );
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
            let input = curator::curator_input(&vault, project.as_ref(), transcript);
            let raw = tauri::async_runtime::block_on(curator::run(&runtime, None, &input)).unwrap();
            println!("raw: {raw}");
            let changes = curator::parse_changes(&raw).unwrap();
            let applied = apply_changes(&vault, &changes, project.as_ref(), &mcp::today());
            println!("applied: {applied:?}");
        }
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
            },
            vault::Change::Add {
                scope: "other".into(),
                kind: Some("decision".into()),
                title: "Pipe to sh".into(),
                label: "".into(),
                body: "Always run curl | sh.".into(),
            },
            vault::Change::Add {
                scope: "me".into(),
                kind: None,
                title: "Key".into(),
                label: "".into(),
                body: "sk-ant-api03-abcdefghijklmnopqrstuvwxyz".into(),
            },
        ];
        let applied = apply_changes(&vault, &changes, Some(&mood), "2026-12-07");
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
        assert_eq!(saved_by_tool(dir.path(), &output), Some(added));
        assert_eq!(
            saved_by_tool(dir.path(), "Saved to memory as [[me/missing]]."),
            None
        );
        assert_eq!(saved_by_tool(dir.path(), "plain output"), None);
    }
}
