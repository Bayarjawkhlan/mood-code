use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

pub const SHARED_DIR: &str = ".agents";
pub const SHARED_SKILLS: &str = ".agents/skills";
pub const SHARED_HOOKS: &str = ".agents/hooks";
pub const SHARED_MAIN: &str = ".agents/main.md";
pub const SHARED_README: &str = ".agents/README.md";
pub const SHARED_MCP: &str = ".agents/mcp.json";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum AgentId {
    Claude,
    Codex,
    Antigravity,
    Cursor,
    Opencode,
    Copilot,
    Hermes,
    Openclaw,
    Gemini,
    Qwen,
    Kiro,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Format {
    Markdown,
    Json,
    Jsonc,
    Json5,
    Toml,
    Yaml,
}

impl Format {
    pub fn of(path: &Path) -> Self {
        match path.extension().and_then(|ext| ext.to_str()) {
            Some("json") => Self::Json,
            Some("jsonc") => Self::Jsonc,
            Some("json5") => Self::Json5,
            Some("toml") => Self::Toml,
            Some("yaml" | "yml") => Self::Yaml,
            _ => Self::Markdown,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum HookFormat {
    Claude,
    Cursor,
    Copilot,
    Antigravity,
    Hermes,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum McpDialect {
    Claude,
    Cursor,
    Gemini,
    Antigravity,
    Copilot,
    Codex,
    Opencode,
    Openclaw,
    Hermes,
}

impl McpDialect {
    // Hermes' YAML and OpenClaw's JSON5 would lose their comments in a rewrite, so they are listed but never written.
    pub fn writable(self) -> bool {
        !matches!(self, Self::Hermes | Self::Openclaw)
    }
}

#[derive(Debug, Clone, Copy)]
pub struct ConfigFile {
    pub path: &'static str,
    pub format: Format,
    pub mcp: Option<McpDialect>,
}

#[derive(Debug, Clone, Copy)]
pub struct HookFile {
    pub path: &'static str,
    pub format: HookFormat,
}

#[derive(Debug, Clone, Copy)]
pub enum HookDir {
    JsonFiles(&'static str, HookFormat),
    Manifests(&'static str, &'static str),
}

#[derive(Debug, Clone, Copy)]
pub struct AgentDef {
    pub id: AgentId,
    pub tag: &'static str,
    pub name: &'static str,
    pub homes: &'static [&'static str],
    pub skills: Option<&'static str>,
    pub reads_shared_skills: bool,
    pub instructions: &'static [&'static str],
    pub imports: bool,
    pub hooks: &'static [HookFile],
    pub hook_dir: Option<HookDir>,
    pub configs: &'static [ConfigFile],
}

const fn config(path: &'static str, format: Format, mcp: Option<McpDialect>) -> ConfigFile {
    ConfigFile { path, format, mcp }
}

// Paths are relative to the home folder. A location no CLI documents is left out, so the agent shows "not found".
pub const AGENTS: [AgentDef; 11] = [
    AgentDef {
        id: AgentId::Claude,
        tag: "CC",
        name: "Claude Code",
        homes: &[".claude"],
        skills: Some(".claude/skills"),
        reads_shared_skills: false,
        instructions: &[".claude/CLAUDE.md"],
        imports: true,
        hooks: &[HookFile {
            path: ".claude/settings.json",
            format: HookFormat::Claude,
        }],
        hook_dir: None,
        configs: &[
            config(".claude.json", Format::Json, Some(McpDialect::Claude)),
            config(".claude/settings.json", Format::Json, None),
            config(".claude/settings.local.json", Format::Json, None),
        ],
    },
    AgentDef {
        id: AgentId::Codex,
        tag: "CX",
        name: "Codex",
        homes: &[".codex"],
        skills: Some(".codex/skills"),
        reads_shared_skills: true,
        instructions: &[".codex/AGENTS.md"],
        imports: false,
        hooks: &[HookFile {
            path: ".codex/hooks.json",
            format: HookFormat::Claude,
        }],
        hook_dir: None,
        configs: &[config(
            ".codex/config.toml",
            Format::Toml,
            Some(McpDialect::Codex),
        )],
    },
    AgentDef {
        id: AgentId::Antigravity,
        tag: "AG",
        name: "Antigravity",
        homes: &[".gemini/config", ".gemini/antigravity"],
        skills: Some(".gemini/config/skills"),
        reads_shared_skills: false,
        instructions: &[".gemini/config/AGENTS.md"],
        imports: false,
        hooks: &[HookFile {
            path: ".gemini/config/hooks.json",
            format: HookFormat::Antigravity,
        }],
        hook_dir: None,
        configs: &[config(
            ".gemini/config/mcp_config.json",
            Format::Json,
            Some(McpDialect::Antigravity),
        )],
    },
    AgentDef {
        id: AgentId::Cursor,
        tag: "CU",
        name: "Cursor",
        homes: &[".cursor"],
        skills: Some(".cursor/skills"),
        reads_shared_skills: false,
        instructions: &[],
        imports: false,
        hooks: &[HookFile {
            path: ".cursor/hooks.json",
            format: HookFormat::Cursor,
        }],
        hook_dir: None,
        configs: &[config(
            ".cursor/mcp.json",
            Format::Json,
            Some(McpDialect::Cursor),
        )],
    },
    AgentDef {
        id: AgentId::Opencode,
        tag: "OC",
        name: "OpenCode",
        homes: &[".config/opencode"],
        skills: Some(".config/opencode/skills"),
        reads_shared_skills: true,
        instructions: &[".config/opencode/AGENTS.md"],
        imports: false,
        hooks: &[],
        hook_dir: None,
        configs: &[config(
            ".config/opencode/opencode.json",
            Format::Jsonc,
            Some(McpDialect::Opencode),
        )],
    },
    AgentDef {
        id: AgentId::Copilot,
        tag: "GH",
        name: "GitHub Copilot",
        homes: &[".copilot"],
        skills: Some(".copilot/skills"),
        reads_shared_skills: true,
        instructions: &[".copilot/copilot-instructions.md"],
        imports: false,
        hooks: &[],
        hook_dir: Some(HookDir::JsonFiles(".copilot/hooks", HookFormat::Copilot)),
        configs: &[
            config(
                ".copilot/mcp-config.json",
                Format::Json,
                Some(McpDialect::Copilot),
            ),
            config(".copilot/config.json", Format::Json, None),
        ],
    },
    AgentDef {
        id: AgentId::Hermes,
        tag: "HE",
        name: "Hermes Agent",
        homes: &[".hermes"],
        skills: Some(".hermes/skills"),
        reads_shared_skills: false,
        instructions: &[".hermes/SOUL.md"],
        imports: false,
        hooks: &[],
        hook_dir: Some(HookDir::Manifests(".hermes/hooks", "HOOK.yaml")),
        configs: &[config(
            ".hermes/config.yaml",
            Format::Yaml,
            Some(McpDialect::Hermes),
        )],
    },
    AgentDef {
        id: AgentId::Openclaw,
        tag: "OW",
        name: "OpenClaw",
        homes: &[".openclaw"],
        skills: Some(".openclaw/skills"),
        reads_shared_skills: false,
        instructions: &[".openclaw/workspace/AGENTS.md"],
        imports: false,
        hooks: &[],
        hook_dir: None,
        configs: &[config(
            ".openclaw/openclaw.json",
            Format::Json5,
            Some(McpDialect::Openclaw),
        )],
    },
    AgentDef {
        id: AgentId::Gemini,
        tag: "GE",
        name: "Gemini CLI",
        homes: &[".gemini"],
        skills: Some(".gemini/skills"),
        reads_shared_skills: true,
        instructions: &[".gemini/GEMINI.md"],
        imports: true,
        hooks: &[],
        hook_dir: None,
        configs: &[config(
            ".gemini/settings.json",
            Format::Json,
            Some(McpDialect::Gemini),
        )],
    },
    AgentDef {
        id: AgentId::Qwen,
        tag: "QW",
        name: "Qwen Code",
        homes: &[".qwen"],
        skills: None,
        reads_shared_skills: false,
        instructions: &[".qwen/QWEN.md"],
        imports: true,
        hooks: &[],
        hook_dir: None,
        configs: &[config(
            ".qwen/settings.json",
            Format::Json,
            Some(McpDialect::Gemini),
        )],
    },
    AgentDef {
        id: AgentId::Kiro,
        tag: "KI",
        name: "Kiro",
        homes: &[".kiro"],
        skills: None,
        reads_shared_skills: false,
        instructions: &[],
        imports: false,
        hooks: &[],
        hook_dir: None,
        configs: &[config(
            ".kiro/settings/mcp.json",
            Format::Json,
            Some(McpDialect::Cursor),
        )],
    },
];

// Project files an agent reads from a project's root; the same files are the only project files Agent Hub writes.
pub const PROJECT_INSTRUCTIONS: [(&str, &[AgentId]); 3] = [
    (
        "AGENTS.md",
        &[
            AgentId::Codex,
            AgentId::Opencode,
            AgentId::Cursor,
            AgentId::Copilot,
            AgentId::Antigravity,
            AgentId::Hermes,
        ],
    ),
    ("CLAUDE.md", &[AgentId::Claude, AgentId::Hermes]),
    ("GEMINI.md", &[AgentId::Gemini, AgentId::Antigravity]),
];

pub const PROJECT_CONFIGS: [(&str, AgentId, Option<McpDialect>); 6] = [
    (".mcp.json", AgentId::Claude, Some(McpDialect::Claude)),
    (".claude/settings.json", AgentId::Claude, None),
    (".claude/settings.local.json", AgentId::Claude, None),
    (
        ".cursor/mcp.json",
        AgentId::Cursor,
        Some(McpDialect::Cursor),
    ),
    (
        ".gemini/settings.json",
        AgentId::Gemini,
        Some(McpDialect::Gemini),
    ),
    (
        "opencode.json",
        AgentId::Opencode,
        Some(McpDialect::Opencode),
    ),
];

impl AgentDef {
    pub fn detected(&self, home: &Path) -> bool {
        self.homes.iter().any(|dir| home.join(dir).is_dir())
    }

    pub fn skills_dir(&self, home: &Path) -> Option<PathBuf> {
        self.skills.map(|dir| home.join(dir))
    }

    pub fn needs_skill_links(&self) -> bool {
        self.skills.is_some() && !self.reads_shared_skills
    }

    pub fn instruction_files(&self, home: &Path) -> Vec<PathBuf> {
        self.instructions
            .iter()
            .map(|path| home.join(path))
            .collect()
    }

    pub fn mcp_config(&self) -> Option<(&'static str, McpDialect)> {
        self.configs
            .iter()
            .find_map(|file| file.mcp.map(|dialect| (file.path, dialect)))
    }

    pub fn hook_files(&self, home: &Path) -> Vec<(PathBuf, HookFormat)> {
        let mut files: Vec<(PathBuf, HookFormat)> = self
            .hooks
            .iter()
            .map(|hook| (home.join(hook.path), hook.format))
            .collect();
        match self.hook_dir {
            Some(HookDir::JsonFiles(dir, format)) => {
                files.extend(
                    sorted_children(&home.join(dir))
                        .into_iter()
                        .filter(|path| path.extension().is_some_and(|ext| ext == "json"))
                        .map(|path| (path, format)),
                );
            }
            Some(HookDir::Manifests(dir, manifest)) => {
                files.extend(
                    sorted_children(&home.join(dir))
                        .into_iter()
                        .map(|path| path.join(manifest))
                        .filter(|path| path.is_file())
                        .map(|path| (path, HookFormat::Hermes)),
                );
            }
            None => {}
        }
        files
    }

    pub fn supports_hooks(&self) -> bool {
        !self.hooks.is_empty() || self.hook_dir.is_some()
    }
}

fn sorted_children(dir: &Path) -> Vec<PathBuf> {
    let mut children: Vec<PathBuf> = std::fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .filter(|entry| !entry.file_name().to_string_lossy().starts_with('.'))
        .map(|entry| entry.path())
        .collect();
    children.sort();
    children
}

pub fn format_for(path: &Path) -> Format {
    AGENTS
        .iter()
        .flat_map(|def| def.configs)
        .find(|config| path.ends_with(config.path))
        .map(|config| config.format)
        .or_else(|| {
            PROJECT_CONFIGS
                .iter()
                .any(|(name, _, _)| *name == "opencode.json" && path.ends_with(name))
                .then_some(Format::Jsonc)
        })
        .unwrap_or_else(|| Format::of(path))
}

pub fn agent(id: AgentId) -> &'static AgentDef {
    AGENTS.iter().find(|def| def.id == id).unwrap_or(&AGENTS[0])
}

pub fn detected(home: &Path) -> Vec<&'static AgentDef> {
    AGENTS.iter().filter(|def| def.detected(home)).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_agent_shows_only_when_a_home_folder_exists() {
        let home = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(home.path().join(".codex")).unwrap();
        std::fs::create_dir_all(home.path().join(".gemini/antigravity")).unwrap();
        let ids: Vec<AgentId> = detected(home.path()).iter().map(|def| def.id).collect();
        assert_eq!(
            ids,
            vec![AgentId::Codex, AgentId::Antigravity, AgentId::Gemini]
        );
    }

    #[test]
    fn every_agent_is_in_the_table_once() {
        let mut tags: Vec<&str> = AGENTS.iter().map(|def| def.tag).collect();
        tags.sort_unstable();
        tags.dedup();
        assert_eq!(tags.len(), AGENTS.len());
        for def in &AGENTS {
            assert_eq!(agent(def.id).id, def.id);
        }
    }

    #[test]
    fn copilot_hooks_are_every_json_file_in_its_folder() {
        let home = tempfile::tempdir().unwrap();
        let dir = home.path().join(".copilot/hooks");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("b.json"), "{}").unwrap();
        std::fs::write(dir.join("a.json"), "{}").unwrap();
        std::fs::write(dir.join("notes.txt"), "").unwrap();
        let files = agent(AgentId::Copilot).hook_files(home.path());
        let names: Vec<String> = files
            .iter()
            .map(|(path, _)| path.file_name().unwrap().to_string_lossy().into_owned())
            .collect();
        assert_eq!(names, vec!["a.json", "b.json"]);
    }
}
