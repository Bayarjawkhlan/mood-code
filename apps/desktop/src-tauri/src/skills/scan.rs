use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

use serde::{Deserialize, Serialize};

pub const MAX_SKILL_BYTES: u64 = 1024 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Agent {
    Claude,
    Codex,
    Shared,
    Cursor,
    Opencode,
    Gemini,
}

const HOME_FOLDERS: [(&str, Agent); 6] = [
    (".agents/skills", Agent::Shared),
    (".claude/skills", Agent::Claude),
    (".codex/skills", Agent::Codex),
    (".cursor/skills", Agent::Cursor),
    (".config/opencode/skills", Agent::Opencode),
    (".gemini/skills", Agent::Gemini),
];

const PROJECT_FOLDERS: [(&str, Agent); 6] = [
    (".agents/skills", Agent::Shared),
    (".claude/skills", Agent::Claude),
    (".codex/skills", Agent::Codex),
    (".cursor/skills", Agent::Cursor),
    (".opencode/skills", Agent::Opencode),
    (".gemini/skills", Agent::Gemini),
];

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum SkillSource {
    Home,
    Project {
        project_id: String,
        project_name: String,
    },
    Plugin {
        plugin_name: String,
    },
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectRef {
    pub id: String,
    pub name: String,
    pub path: String,
}

#[derive(Debug, Clone)]
pub struct FolderSpec {
    pub path: PathBuf,
    pub agent: Agent,
    pub source: SkillSource,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Skill {
    id: String,
    name: String,
    description: String,
    source: SkillSource,
    agents: Vec<Agent>,
    updated_at: u64,
    file: String,
    dir: String,
    links: Vec<String>,
    copies: Vec<String>,
    manual_only: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillFolder {
    path: String,
    agent: Agent,
    source: SkillSource,
    exists: bool,
    count: usize,
    skipped: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillScan {
    home: String,
    skills: Vec<Skill>,
    folders: Vec<SkillFolder>,
}

#[derive(Default, Deserialize)]
pub(crate) struct SkillMeta {
    pub name: Option<String>,
    pub description: Option<String>,
    #[serde(rename = "disable-model-invocation")]
    pub disable_model_invocation: Option<bool>,
}

pub(crate) fn split_front_matter(text: &str) -> (Option<&str>, &str) {
    let text = text.trim_start_matches('\u{feff}');
    let Some(rest) = text
        .strip_prefix("---\r\n")
        .or_else(|| text.strip_prefix("---\n"))
    else {
        return (None, text);
    };
    let mut offset = 0;
    for line in rest.split_inclusive('\n') {
        if line.trim_end() == "---" {
            return (Some(&rest[..offset]), &rest[offset + line.len()..]);
        }
        offset += line.len();
    }
    (None, text)
}

// Hand-written front matter is often not valid YAML ("description: Mondays: post"); read it line by line then.
fn loose_meta(front: &str) -> SkillMeta {
    let field = |key: &str| {
        front.lines().find_map(|line| {
            let value = line.strip_prefix(key)?.strip_prefix(':')?.trim();
            Some(value.trim_matches(|c| c == '"' || c == '\'').to_owned())
        })
    };
    SkillMeta {
        name: field("name"),
        description: field("description"),
        disable_model_invocation: field("disable-model-invocation").map(|value| value == "true"),
    }
}

pub(crate) fn read_meta(text: &str) -> (SkillMeta, &str) {
    let (front, body) = split_front_matter(text);
    let meta = front
        .map(|front| yaml_serde::from_str::<SkillMeta>(front).unwrap_or_else(|_| loose_meta(front)))
        .unwrap_or_default();
    (meta, body)
}

fn trimmed(value: Option<String>) -> Option<String> {
    value
        .map(|value| value.trim().to_owned())
        .filter(|value| !value.is_empty())
}

// A skill needs both: agents pick a skill by its description, and list it by its name.
pub fn name_and_description(text: &str) -> Option<(String, String)> {
    let (meta, _) = read_meta(text);
    Some((trimmed(meta.name)?, trimmed(meta.description)?))
}

pub fn home_folders(home: &Path) -> Vec<FolderSpec> {
    HOME_FOLDERS
        .iter()
        .map(|(relative, agent)| FolderSpec {
            path: home.join(relative),
            agent: *agent,
            source: SkillSource::Home,
        })
        .collect()
}

pub fn project_folders(project: &ProjectRef) -> Vec<FolderSpec> {
    PROJECT_FOLDERS
        .iter()
        .map(|(relative, agent)| FolderSpec {
            path: Path::new(&project.path).join(relative),
            agent: *agent,
            source: SkillSource::Project {
                project_id: project.id.clone(),
                project_name: project.name.clone(),
            },
        })
        .collect()
}

fn plugin_name(key: &str) -> String {
    key.split_once('@').map_or(key, |(name, _)| name).to_owned()
}

fn claude_plugin_folders(home: &Path) -> Vec<FolderSpec> {
    let file = home.join(".claude/plugins/installed_plugins.json");
    let Ok(bytes) = std::fs::read(file) else {
        return Vec::new();
    };
    let Ok(value) = serde_json::from_slice::<serde_json::Value>(&bytes) else {
        return Vec::new();
    };
    let Some(plugins) = value.get("plugins").and_then(serde_json::Value::as_object) else {
        return Vec::new();
    };
    plugins
        .iter()
        .flat_map(|(key, installs)| {
            installs
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|install| install.get("installPath")?.as_str())
                .map(move |path| FolderSpec {
                    path: Path::new(path).join("skills"),
                    agent: Agent::Claude,
                    source: SkillSource::Plugin {
                        plugin_name: plugin_name(key),
                    },
                })
        })
        .collect()
}

fn newest_child(dir: &Path) -> Option<PathBuf> {
    std::fs::read_dir(dir)
        .ok()?
        .filter_map(Result::ok)
        .filter(|entry| entry.file_type().is_ok_and(|kind| kind.is_dir()))
        .filter(|entry| !entry.file_name().to_string_lossy().starts_with('.'))
        .max_by_key(|entry| entry.metadata().and_then(|meta| meta.modified()).ok())
        .map(|entry| entry.path())
}

// Codex keeps each enabled plugin as `[plugins."name@marketplace"]` in config.toml and its files under
// plugins/cache/<marketplace>/<name>/<version>; the newest version folder is the one it loads.
fn codex_plugin_folders(home: &Path) -> Vec<FolderSpec> {
    let Ok(text) = std::fs::read_to_string(home.join(".codex/config.toml")) else {
        return Vec::new();
    };
    let Ok(config) = text.parse::<toml::Table>() else {
        return Vec::new();
    };
    let Some(plugins) = config.get("plugins").and_then(toml::Value::as_table) else {
        return Vec::new();
    };
    plugins
        .iter()
        .filter(|(_, entry)| entry.get("enabled").and_then(toml::Value::as_bool) != Some(false))
        .filter_map(|(key, _)| {
            let (name, marketplace) = key.split_once('@')?;
            let plugin = home
                .join(".codex/plugins/cache")
                .join(marketplace)
                .join(name);
            Some(FolderSpec {
                path: newest_child(&plugin)?.join("skills"),
                agent: Agent::Codex,
                source: SkillSource::Plugin {
                    plugin_name: name.to_owned(),
                },
            })
        })
        .collect()
}

pub fn plugin_folders(home: &Path) -> Vec<FolderSpec> {
    let mut seen = BTreeSet::new();
    claude_plugin_folders(home)
        .into_iter()
        .chain(codex_plugin_folders(home))
        .filter(|spec| spec.path.is_dir() && seen.insert(spec.path.clone()))
        .collect()
}

pub fn all_folders(home: &Path, projects: &[ProjectRef]) -> Vec<FolderSpec> {
    let mut folders = home_folders(home);
    folders.extend(plugin_folders(home));
    folders.extend(projects.iter().flat_map(project_folders));
    folders
}

#[derive(Debug, Clone)]
struct Found {
    entry: PathBuf,
    is_link: bool,
    dir: PathBuf,
    file: PathBuf,
    name: String,
    description: String,
    updated_at: u64,
    manual_only: bool,
}

struct FolderResult {
    exists: bool,
    skipped: usize,
    found: Vec<Found>,
}

fn modified_ms(path: &Path) -> u64 {
    std::fs::metadata(path)
        .and_then(|meta| meta.modified())
        .ok()
        .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
        .map_or(0, |duration| {
            u64::try_from(duration.as_millis()).unwrap_or(u64::MAX)
        })
}

enum EntryResult {
    Skill(Found),
    Skipped,
    NotASkill,
}

// Only one level is read, and `canonicalize` fails on a link loop, so a loop is skipped rather than followed.
fn read_entry(entry: &Path) -> EntryResult {
    let Ok(link_meta) = std::fs::symlink_metadata(entry) else {
        return EntryResult::NotASkill;
    };
    let is_link = link_meta.file_type().is_symlink();
    let Ok(meta) = std::fs::metadata(entry) else {
        return if is_link {
            EntryResult::Skipped
        } else {
            EntryResult::NotASkill
        };
    };
    if !meta.is_dir() {
        return EntryResult::NotASkill;
    }
    let skill_md = entry.join("SKILL.md");
    let Ok(file_meta) = std::fs::metadata(&skill_md) else {
        return EntryResult::NotASkill;
    };
    if !file_meta.is_file() || file_meta.len() > MAX_SKILL_BYTES {
        return EntryResult::Skipped;
    }
    let (Ok(dir), Ok(file)) = (entry.canonicalize(), skill_md.canonicalize()) else {
        return EntryResult::Skipped;
    };
    let Ok(text) = crate::system::guarded::read_to_string(&file) else {
        return EntryResult::Skipped;
    };
    let Some((name, description)) = name_and_description(&text) else {
        return EntryResult::Skipped;
    };
    let manual_only = read_meta(&text).0.disable_model_invocation == Some(true);
    EntryResult::Skill(Found {
        entry: entry.to_path_buf(),
        is_link,
        updated_at: modified_ms(&file),
        dir,
        file,
        name,
        description,
        manual_only,
    })
}

fn scan_folder(spec: &FolderSpec) -> FolderResult {
    let Ok(listing) = std::fs::read_dir(&spec.path) else {
        return FolderResult {
            exists: spec.path.is_dir(),
            skipped: 0,
            found: Vec::new(),
        };
    };
    let mut entries: Vec<PathBuf> = listing
        .filter_map(Result::ok)
        .filter(|entry| !entry.file_name().to_string_lossy().starts_with('.'))
        .map(|entry| entry.path())
        .collect();
    entries.sort();
    let mut result = FolderResult {
        exists: true,
        skipped: 0,
        found: Vec::new(),
    };
    for entry in entries {
        match read_entry(&entry) {
            EntryResult::Skill(found) => result.found.push(found),
            EntryResult::Skipped => result.skipped += 1,
            EntryResult::NotASkill => {}
        }
    }
    result
}

struct Group {
    found: Found,
    source: SkillSource,
    has_real_entry: bool,
    agents: BTreeSet<Agent>,
    links: Vec<String>,
}

fn path_string(path: &Path) -> String {
    path.to_string_lossy().into_owned()
}

// One row per real SKILL.md: entries that resolve to the same file are merged, and the source is the folder that
// holds the real folder rather than a link to it.
fn merge(results: &[(&FolderSpec, &FolderResult)]) -> Vec<Skill> {
    let mut groups: BTreeMap<PathBuf, Group> = BTreeMap::new();
    for (spec, result) in results {
        for found in &result.found {
            let group = groups.entry(found.file.clone()).or_insert_with(|| Group {
                found: found.clone(),
                source: spec.source.clone(),
                has_real_entry: !found.is_link,
                agents: BTreeSet::new(),
                links: Vec::new(),
            });
            group.agents.insert(spec.agent);
            if found.is_link {
                let entry = path_string(&found.entry);
                if !group.links.contains(&entry) {
                    group.links.push(entry);
                }
            } else if !group.has_real_entry {
                group.has_real_entry = true;
                group.source = spec.source.clone();
            }
        }
    }
    let mut by_name: HashMap<String, Vec<String>> = HashMap::new();
    for (file, group) in &groups {
        by_name
            .entry(group.found.name.clone())
            .or_default()
            .push(path_string(file));
    }
    let mut skills: Vec<Skill> = groups
        .into_values()
        .map(|group| {
            let file = path_string(&group.found.file);
            let copies = by_name
                .get(&group.found.name)
                .into_iter()
                .flatten()
                .filter(|other| **other != file)
                .cloned()
                .collect();
            Skill {
                id: file.clone(),
                name: group.found.name,
                description: group.found.description,
                source: group.source,
                agents: group.agents.into_iter().collect(),
                updated_at: group.found.updated_at,
                dir: path_string(&group.found.dir),
                file,
                links: group.links,
                copies,
                manual_only: group.found.manual_only,
            }
        })
        .collect();
    skills.sort_by(|a, b| {
        a.name
            .to_lowercase()
            .cmp(&b.name.to_lowercase())
            .then_with(|| a.file.cmp(&b.file))
    });
    skills
}

pub fn scan(home: &Path, folders: &[FolderSpec]) -> SkillScan {
    let results: Vec<FolderResult> = folders.iter().map(scan_folder).collect();
    let pairs: Vec<(&FolderSpec, &FolderResult)> = folders.iter().zip(results.iter()).collect();
    let skills = merge(&pairs);
    let folders = pairs
        .iter()
        .map(|(spec, result)| SkillFolder {
            path: path_string(&spec.path),
            agent: spec.agent,
            source: spec.source.clone(),
            exists: result.exists,
            count: result.found.len(),
            skipped: result.skipped,
        })
        .collect();
    SkillScan {
        home: path_string(home),
        skills,
        folders,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    struct TempDir(PathBuf);

    impl TempDir {
        fn new(name: &str) -> Self {
            let path = std::env::temp_dir().join(format!(
                "mood-code-skills-scan-{name}-{}",
                std::process::id()
            ));
            let _ = std::fs::remove_dir_all(&path);
            std::fs::create_dir_all(&path).unwrap();
            Self(path.canonicalize().unwrap())
        }

        fn skill(&self, relative: &str, name: &str) {
            let dir = self.0.join(relative);
            std::fs::create_dir_all(&dir).unwrap();
            std::fs::write(
                dir.join("SKILL.md"),
                format!("---\nname: {name}\ndescription: Does {name} things\n---\n\n# {name}\n"),
            )
            .unwrap();
        }

        #[cfg(unix)]
        fn link(&self, relative: &str, target: &str) {
            let path = self.0.join(relative);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::os::unix::fs::symlink(target, path).unwrap();
        }
    }

    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    #[cfg(unix)]
    fn project(dir: &TempDir) -> ProjectRef {
        ProjectRef {
            id: "p1".into(),
            name: "web".into(),
            path: path_string(&dir.0.join("web")),
        }
    }

    #[cfg(unix)]
    fn folder<'a>(scan: &'a SkillScan, path: &Path) -> &'a SkillFolder {
        scan.folders
            .iter()
            .find(|folder| folder.path == path_string(path))
            .unwrap()
    }

    #[test]
    fn front_matter_needs_a_name_and_a_description() {
        assert_eq!(
            name_and_description("---\nname: pdf\ndescription: Read PDFs\n---\nbody"),
            Some(("pdf".into(), "Read PDFs".into()))
        );
        assert_eq!(
            name_and_description("---\nname: x\ndescription: Mondays: post\n---\n"),
            Some(("x".into(), "Mondays: post".into()))
        );
        assert_eq!(name_and_description("---\nname: pdf\n---\nbody"), None);
        assert_eq!(name_and_description("# pdf\n\nno front matter"), None);
    }

    #[test]
    #[cfg(unix)]
    fn relative_links_into_agents_skills_are_one_row_with_both_agents() {
        let home = TempDir::new("links");
        home.skill(".agents/skills/app-icon", "app-icon");
        home.link(".claude/skills/app-icon", "../../.agents/skills/app-icon");
        let scan = scan(&home.0, &home_folders(&home.0));
        assert_eq!(scan.skills.len(), 1);
        let skill = &scan.skills[0];
        assert_eq!(skill.name, "app-icon");
        assert_eq!(skill.agents, vec![Agent::Claude, Agent::Shared]);
        assert_eq!(skill.source, SkillSource::Home);
        assert_eq!(
            skill.dir,
            path_string(&home.0.join(".agents/skills/app-icon"))
        );
        assert_eq!(
            skill.links,
            vec![path_string(&home.0.join(".claude/skills/app-icon"))]
        );
        assert!(skill.copies.is_empty());
        assert_eq!(folder(&scan, &home.0.join(".claude/skills")).count, 1);
        assert!(!folder(&scan, &home.0.join(".cursor/skills")).exists);
    }

    #[test]
    fn true_copies_with_one_name_stay_separate_rows() {
        let home = TempDir::new("copies");
        home.skill(".agents/skills/pdf", "pdf");
        home.skill(".claude/skills/pdf", "pdf");
        let scan = scan(&home.0, &home_folders(&home.0));
        assert_eq!(scan.skills.len(), 2);
        assert_eq!(scan.skills[0].copies, vec![scan.skills[1].file.clone()]);
        assert_eq!(scan.skills[1].copies, vec![scan.skills[0].file.clone()]);
    }

    #[test]
    #[cfg(unix)]
    fn a_skills_folder_linked_to_agents_skills_merges_without_links() {
        let root = TempDir::new("folder-link");
        let project = project(&root);
        root.skill("web/.agents/skills/check", "check");
        root.link("web/.claude/skills", "../.agents/skills");
        let scan = scan(&root.0, &project_folders(&project));
        assert_eq!(scan.skills.len(), 1);
        let skill = &scan.skills[0];
        assert_eq!(skill.agents, vec![Agent::Claude, Agent::Shared]);
        assert!(skill.links.is_empty());
        assert_eq!(
            skill.source,
            SkillSource::Project {
                project_id: "p1".into(),
                project_name: "web".into()
            }
        );
    }

    #[test]
    #[cfg(unix)]
    fn a_project_link_to_a_home_skill_keeps_the_home_source() {
        let root = TempDir::new("cross");
        let project = project(&root);
        root.skill(".agents/skills/ardia", "ardia");
        std::fs::create_dir_all(root.0.join("web")).unwrap();
        root.link(
            "web/.claude/skills/ardia",
            &path_string(&root.0.join(".agents/skills/ardia")),
        );
        let mut folders = project_folders(&project);
        folders.extend(home_folders(&root.0));
        let scan = scan(&root.0, &folders);
        assert_eq!(scan.skills.len(), 1);
        assert_eq!(scan.skills[0].source, SkillSource::Home);
        assert_eq!(scan.skills[0].agents, vec![Agent::Claude, Agent::Shared]);
    }

    #[test]
    #[cfg(unix)]
    fn broken_links_loops_and_bad_front_matter_are_skipped() {
        let home = TempDir::new("skipped");
        home.skill(".claude/skills/good", "good");
        home.link(".claude/skills/broken", "../../nowhere");
        home.link(".claude/skills/loop", "loop");
        let bad = home.0.join(".claude/skills/bad");
        std::fs::create_dir_all(&bad).unwrap();
        std::fs::write(bad.join("SKILL.md"), "---\nname: bad\n---\n").unwrap();
        std::fs::create_dir_all(home.0.join(".claude/skills/notes")).unwrap();
        std::fs::write(home.0.join(".claude/skills/README.md"), "hi").unwrap();
        let scan = scan(&home.0, &home_folders(&home.0));
        let claude = folder(&scan, &home.0.join(".claude/skills"));
        assert_eq!(claude.count, 1);
        assert_eq!(claude.skipped, 3);
        assert_eq!(scan.skills.len(), 1);
    }

    #[test]
    fn codex_system_skills_are_not_listed() {
        let home = TempDir::new("codex");
        home.skill(".codex/skills/.system/imagegen", "imagegen");
        home.skill(".codex/skills/mine", "mine");
        let scan = scan(&home.0, &home_folders(&home.0));
        let names: Vec<&str> = scan
            .skills
            .iter()
            .map(|skill| skill.name.as_str())
            .collect();
        assert_eq!(names, vec!["mine"]);
        assert_eq!(scan.skills[0].agents, vec![Agent::Codex]);
    }

    #[test]
    fn plugin_folders_come_from_installed_plugins_and_codex_config() {
        let home = TempDir::new("plugins");
        let install = home.0.join(".claude/plugins/cache/market/expo/1.0.0");
        home.skill(
            ".claude/plugins/cache/market/expo/1.0.0/skills/expo-router",
            "expo-router",
        );
        std::fs::write(
            home.0.join(".claude/plugins/installed_plugins.json"),
            serde_json::json!({
                "version": 2,
                "plugins": { "expo@market": [{ "scope": "user", "installPath": path_string(&install) }] }
            })
            .to_string(),
        )
        .unwrap();
        home.skill(
            ".codex/plugins/cache/openai/figma/2.0.0/skills/figma-use",
            "figma-use",
        );
        std::fs::write(
            home.0.join(".codex/config.toml"),
            "[plugins.\"figma@openai\"]\nenabled = true\n\n[plugins.\"off@openai\"]\nenabled = false\n",
        )
        .unwrap();
        let folders = plugin_folders(&home.0);
        assert_eq!(folders.len(), 2);
        let scan = scan(&home.0, &folders);
        let rows: Vec<(&str, &SkillSource, &[Agent])> = scan
            .skills
            .iter()
            .map(|skill| (skill.name.as_str(), &skill.source, skill.agents.as_slice()))
            .collect();
        assert_eq!(
            rows,
            vec![
                (
                    "expo-router",
                    &SkillSource::Plugin {
                        plugin_name: "expo".into()
                    },
                    &[Agent::Claude][..]
                ),
                (
                    "figma-use",
                    &SkillSource::Plugin {
                        plugin_name: "figma".into()
                    },
                    &[Agent::Codex][..]
                ),
            ]
        );
    }

    #[test]
    fn scan_serializes_camel_case_for_the_frontend() {
        let source = SkillSource::Project {
            project_id: "p1".into(),
            project_name: "web".into(),
        };
        assert_eq!(
            serde_json::to_string(&source).unwrap(),
            r#"{"type":"project","projectId":"p1","projectName":"web"}"#
        );
        assert_eq!(
            serde_json::to_string(&Agent::Opencode).unwrap(),
            r#""opencode""#
        );
    }
}
