use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::error::{AppError, AppResult};
use crate::skills::install::relative_path;

use super::files::{self, Allowed, MISSING, WriteOutcome};
use super::mcp::{self, McpServer};
use super::registry::{
    AgentDef, AgentId, Format, SHARED_DIR, SHARED_HOOKS, SHARED_MAIN, SHARED_MCP, SHARED_README,
    SHARED_SKILLS, agent, format_for,
};

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ProblemKind {
    SharedInstructionsMissing,
    SkillsNotLinked,
    SkillCopies,
    InstructionsNotShared,
    McpMissing,
    HooksNotShared,
}

impl ProblemKind {
    fn fixable(self) -> bool {
        self != Self::HooksNotShared
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProblemItem {
    pub agent: AgentId,
    pub names: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Problem {
    pub kind: ProblemKind,
    pub fixable: bool,
    pub items: Vec<ProblemItem>,
    pub source: Option<AgentId>,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Ratio {
    pub using: usize,
    pub of: usize,
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SharedSummary {
    pub path: String,
    pub skills: usize,
    pub instruction_files: usize,
    pub hook_scripts: usize,
    pub mcp_servers: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentSync {
    pub id: AgentId,
    pub problems: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncReport {
    pub shared: SharedSummary,
    pub agents: Vec<AgentSync>,
    pub skills: Ratio,
    pub instructions: Ratio,
    pub hooks: Ratio,
    pub problems: Vec<Problem>,
}

fn child_names(dir: &Path, keep: impl Fn(&Path) -> bool) -> Vec<String> {
    let mut names: Vec<String> = std::fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .filter(|entry| !entry.file_name().to_string_lossy().starts_with('.'))
        .filter(|entry| keep(&entry.path()))
        .map(|entry| entry.file_name().to_string_lossy().into_owned())
        .collect();
    names.sort();
    names
}

pub fn shared_skills(home: &Path) -> Vec<String> {
    child_names(&home.join(SHARED_SKILLS), |path| {
        path.join("SKILL.md").is_file()
    })
}

fn hook_scripts(home: &Path) -> Vec<String> {
    child_names(&home.join(SHARED_HOOKS), Path::is_file)
}

fn shared_servers(home: &Path) -> Vec<McpServer> {
    mcp::list_file(
        &home.join(SHARED_MCP),
        Format::Json,
        super::registry::McpDialect::Claude,
    )
    .unwrap_or_default()
}

#[derive(Debug, PartialEq, Eq)]
enum SkillState {
    Linked,
    Missing,
    Copy,
    Other,
}

fn skill_state(entry: &Path, shared: &Path) -> SkillState {
    let Ok(meta) = std::fs::symlink_metadata(entry) else {
        return SkillState::Missing;
    };
    match (entry.canonicalize(), shared.canonicalize()) {
        (Ok(at), Ok(want)) if at == want => SkillState::Linked,
        _ if meta.file_type().is_symlink() => SkillState::Other,
        _ if meta.is_dir() => SkillState::Copy,
        _ => SkillState::Other,
    }
}

fn mentions_main(text: &str) -> bool {
    text.contains(SHARED_MAIN)
}

fn pointer_line(def: &AgentDef) -> String {
    if def.imports {
        format!("@~/{SHARED_MAIN}")
    } else {
        format!("Read and follow the shared instructions in ~/{SHARED_MAIN}.")
    }
}

fn instruction_source(home: &Path, agents: &[&AgentDef]) -> Option<(AgentId, PathBuf)> {
    agents.iter().find_map(|def| {
        def.instruction_files(home)
            .into_iter()
            .find(|path| path.is_file())
            .map(|path| (def.id, path))
    })
}

struct Collector {
    problems: BTreeMap<ProblemKind, Vec<ProblemItem>>,
}

impl Collector {
    fn add(&mut self, kind: ProblemKind, agent: AgentId, names: Vec<String>) {
        self.problems
            .entry(kind)
            .or_default()
            .push(ProblemItem { agent, names });
    }
}

pub fn check(home: &Path, agents: &[&AgentDef]) -> SyncReport {
    let skills = shared_skills(home);
    let scripts = hook_scripts(home);
    let servers = shared_servers(home);
    let main_exists = home.join(SHARED_MAIN).is_file();
    let mut found = Collector {
        problems: BTreeMap::new(),
    };
    let mut skill_ratio = Ratio::default();
    let mut instruction_ratio = Ratio::default();
    let mut hook_ratio = Ratio::default();

    for def in agents {
        if let Some(dir) = def.skills_dir(home) {
            skill_ratio.of += 1;
            if def.reads_shared_skills {
                skill_ratio.using += 1;
            } else {
                let mut missing = Vec::new();
                let mut copies = Vec::new();
                for name in &skills {
                    match skill_state(&dir.join(name), &home.join(SHARED_SKILLS).join(name)) {
                        SkillState::Missing => missing.push(name.clone()),
                        SkillState::Copy => copies.push(name.clone()),
                        SkillState::Linked | SkillState::Other => {}
                    }
                }
                if missing.is_empty() && copies.is_empty() && !skills.is_empty() {
                    skill_ratio.using += 1;
                }
                if !missing.is_empty() {
                    found.add(ProblemKind::SkillsNotLinked, def.id, missing);
                }
                if !copies.is_empty() {
                    found.add(ProblemKind::SkillCopies, def.id, copies);
                }
            }
        }
        if let Some(file) = def.instruction_files(home).first() {
            instruction_ratio.of += 1;
            let text = crate::system::guarded::read_to_string(file).unwrap_or_default();
            if mentions_main(&text) {
                instruction_ratio.using += 1;
            } else if main_exists {
                found.add(ProblemKind::InstructionsNotShared, def.id, Vec::new());
            } else {
                found.add(ProblemKind::SharedInstructionsMissing, def.id, Vec::new());
            }
        }
        let hook_files = def.hook_files(home);
        let existing: Vec<String> = hook_files
            .iter()
            .filter_map(|(path, _)| crate::system::guarded::read_to_string(path).ok())
            .collect();
        if def.supports_hooks() && !existing.is_empty() {
            hook_ratio.of += 1;
            if existing.iter().any(|text| text.contains(SHARED_HOOKS)) {
                hook_ratio.using += 1;
            } else if !scripts.is_empty() {
                found.add(ProblemKind::HooksNotShared, def.id, Vec::new());
            }
        }
        if let Some((path, dialect)) = def.mcp_config()
            && dialect.writable()
            && !servers.is_empty()
        {
            let file = home.join(path);
            if let Ok(have) = mcp::list_file(&file, format_for(&file), dialect) {
                let missing: Vec<String> = servers
                    .iter()
                    .filter(|server| !have.iter().any(|other| other.name == server.name))
                    .map(|server| server.name.clone())
                    .collect();
                if !missing.is_empty() {
                    found.add(ProblemKind::McpMissing, def.id, missing);
                }
            }
        }
    }

    let source = instruction_source(home, agents).map(|(id, _)| id);
    let problems: Vec<Problem> = found
        .problems
        .into_iter()
        .map(|(kind, items)| Problem {
            kind,
            fixable: kind.fixable(),
            source: (kind == ProblemKind::SharedInstructionsMissing)
                .then_some(source)
                .flatten(),
            items,
        })
        .collect();
    let agent_rows = agents
        .iter()
        .map(|def| AgentSync {
            id: def.id,
            problems: problems
                .iter()
                .filter(|problem| problem.items.iter().any(|item| item.agent == def.id))
                .count(),
        })
        .collect();
    let instruction_files = [SHARED_README, SHARED_MAIN]
        .iter()
        .filter(|file| home.join(file).is_file())
        .count();
    SyncReport {
        shared: SharedSummary {
            path: home.join(SHARED_DIR).to_string_lossy().into_owned(),
            skills: skills.len(),
            instruction_files,
            hook_scripts: scripts.len(),
            mcp_servers: servers.len(),
        },
        agents: agent_rows,
        skills: skill_ratio,
        instructions: instruction_ratio,
        hooks: hook_ratio,
        problems,
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum LineKind {
    Same,
    Add,
    Remove,
    Gap,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiffLine {
    pub kind: LineKind,
    pub text: String,
}

const CONTEXT: usize = 2;
const MAX_DIFF_LINES: usize = 60;

// The edits Agent Sync makes are insertions in one place, so the common head and tail are enough of a diff.
pub fn diff(before: &str, after: &str) -> Vec<DiffLine> {
    let old: Vec<&str> = before.lines().collect();
    let new: Vec<&str> = after.lines().collect();
    let head = old.iter().zip(&new).take_while(|(a, b)| a == b).count();
    let tail = old[head..]
        .iter()
        .rev()
        .zip(new[head..].iter().rev())
        .take_while(|(a, b)| a == b)
        .count();
    let line = |kind, text: &str| DiffLine {
        kind,
        text: text.to_owned(),
    };
    let mut lines = Vec::new();
    let start = head.saturating_sub(CONTEXT);
    if start > 0 {
        lines.push(line(LineKind::Gap, ""));
    }
    lines.extend(
        old[start..head]
            .iter()
            .map(|text| line(LineKind::Same, text)),
    );
    lines.extend(
        old[head..old.len() - tail]
            .iter()
            .map(|text| line(LineKind::Remove, text)),
    );
    lines.extend(
        new[head..new.len() - tail]
            .iter()
            .map(|text| line(LineKind::Add, text)),
    );
    let end = (old.len() - tail + CONTEXT).min(old.len());
    lines.extend(
        old[old.len() - tail..end]
            .iter()
            .map(|text| line(LineKind::Same, text)),
    );
    if end < old.len() {
        lines.push(line(LineKind::Gap, ""));
    }
    if lines.len() > MAX_DIFF_LINES {
        lines.truncate(MAX_DIFF_LINES);
        lines.push(line(LineKind::Gap, ""));
    }
    lines
}

#[derive(Debug, Clone, Serialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Op {
    Create {
        path: String,
        agent: Option<AgentId>,
        diff: Vec<DiffLine>,
        #[serde(skip)]
        text: String,
    },
    Link {
        path: String,
        target: String,
        agent: AgentId,
    },
    Replace {
        path: String,
        target: String,
        agent: AgentId,
    },
    Edit {
        path: String,
        agent: Option<AgentId>,
        diff: Vec<DiffLine>,
        #[serde(skip)]
        base: String,
        #[serde(skip)]
        text: String,
    },
}

impl Op {
    pub fn path(&self) -> &str {
        match self {
            Self::Create { path, .. }
            | Self::Link { path, .. }
            | Self::Replace { path, .. }
            | Self::Edit { path, .. } => path,
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Skipped {
    pub path: String,
    pub reason: String,
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Plan {
    pub ops: Vec<Op>,
    pub skipped: Vec<Skipped>,
}

fn path_text(path: &Path) -> String {
    path.to_string_lossy().into_owned()
}

pub fn create_op(path: &Path, text: String, agent: Option<AgentId>) -> Op {
    Op::Create {
        path: path_text(path),
        agent,
        diff: diff("", &text),
        text,
    }
}

pub fn edit_op(path: &Path, before: &str, after: String, agent: Option<AgentId>) -> Op {
    Op::Edit {
        path: path_text(path),
        agent,
        diff: diff(before, &after),
        base: files::version_of(before.as_bytes()),
        text: after,
    }
}

fn append_line(text: &str, line: &str) -> String {
    let mut out = text.trim_end_matches('\n').to_owned();
    if !out.is_empty() {
        out.push_str("\n\n");
    }
    out.push_str(line);
    out.push('\n');
    out
}

const MAIN_TEMPLATE: &str = "# Shared instructions\n\nEvery agent on this Mac reads this file.\n";

pub fn mcp_op(home: &Path, def: &AgentDef, server: &McpServer) -> Result<Op, String> {
    let (path, dialect) = def
        .mcp_config()
        .ok_or_else(|| "This agent has no MCP config.".to_owned())?;
    let path = home.join(path);
    let format = format_for(&path);
    let before = crate::system::guarded::read_to_string(&path).ok();
    let after = mcp::insert(before.as_deref().unwrap_or(""), format, dialect, server)
        .map_err(|error| error.to_string())?;
    Ok(match before {
        Some(before) => edit_op(&path, &before, after, Some(def.id)),
        None => create_op(&path, after, Some(def.id)),
    })
}

fn push(plan: &mut Plan, path: &Path, op: Result<Op, String>) {
    match op {
        Ok(op) => plan.ops.push(op),
        Err(reason) => plan.skipped.push(Skipped {
            path: path_text(path),
            reason,
        }),
    }
}

pub fn plan(home: &Path, agents: &[&AgentDef], kinds: &[ProblemKind]) -> Plan {
    let report = check(home, agents);
    let mut plan = Plan::default();
    for problem in report
        .problems
        .iter()
        .filter(|problem| problem.fixable && kinds.contains(&problem.kind))
    {
        if problem.kind == ProblemKind::SharedInstructionsMissing {
            let main = home.join(SHARED_MAIN);
            let text = instruction_source(home, agents)
                .and_then(|(_, path)| crate::system::guarded::read_to_string(path).ok())
                .unwrap_or_else(|| MAIN_TEMPLATE.to_owned());
            plan.ops.push(create_op(&main, text, None));
            continue;
        }
        for item in &problem.items {
            let def = agent(item.agent);
            match problem.kind {
                ProblemKind::SkillsNotLinked | ProblemKind::SkillCopies => {
                    let Some(dir) = def.skills_dir(home) else {
                        continue;
                    };
                    for name in &item.names {
                        let path = path_text(&dir.join(name));
                        let target = path_text(&home.join(SHARED_SKILLS).join(name));
                        plan.ops.push(if problem.kind == ProblemKind::SkillCopies {
                            Op::Replace {
                                path,
                                target,
                                agent: def.id,
                            }
                        } else {
                            Op::Link {
                                path,
                                target,
                                agent: def.id,
                            }
                        });
                    }
                }
                ProblemKind::InstructionsNotShared => {
                    let Some(file) = def.instruction_files(home).into_iter().next() else {
                        continue;
                    };
                    let before = crate::system::guarded::read_to_string(&file).ok();
                    let after = append_line(before.as_deref().unwrap_or(""), &pointer_line(def));
                    plan.ops.push(match before {
                        Some(before) => edit_op(&file, &before, after, Some(def.id)),
                        None => create_op(&file, after, Some(def.id)),
                    });
                }
                ProblemKind::McpMissing => {
                    let servers = shared_servers(home);
                    for server in servers
                        .iter()
                        .filter(|server| item.names.contains(&server.name))
                    {
                        let path = def
                            .mcp_config()
                            .map(|(path, _)| home.join(path))
                            .unwrap_or_default();
                        push(&mut plan, &path, mcp_op(home, def, server));
                    }
                }
                ProblemKind::SharedInstructionsMissing | ProblemKind::HooksNotShared => {}
            }
        }
    }
    merge_edits(plan)
}

// Two shared servers missing from one agent are two inserts into one file; the second must start from the first.
fn merge_edits(plan: Plan) -> Plan {
    let mut merged: Vec<Op> = Vec::new();
    let mut skipped = plan.skipped;
    for op in plan.ops {
        let earlier = merged.iter().position(|other| other.path() == op.path());
        match (earlier, &op) {
            (Some(_), Op::Edit { path, .. } | Op::Create { path, .. }) => skipped.push(Skipped {
                path: path.clone(),
                reason: "Check again after this fix to add the rest.".to_owned(),
            }),
            _ => merged.push(op),
        }
    }
    Plan {
        ops: merged,
        skipped,
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpResult {
    pub path: String,
    pub error: Option<String>,
}

#[cfg(unix)]
fn make_link(target: &Path, link: &Path) -> std::io::Result<()> {
    std::os::unix::fs::symlink(target, link)
}

#[cfg(windows)]
fn make_link(target: &Path, link: &Path) -> std::io::Result<()> {
    std::os::windows::fs::symlink_dir(target, link)
}

pub fn link_skill(link: &Path, target: &Path) -> AppResult<()> {
    if std::fs::symlink_metadata(link).is_ok() {
        return Err(AppError::msg("Something is already there."));
    }
    let parent = link
        .parent()
        .ok_or_else(|| AppError::msg("Path has no parent folder"))?;
    std::fs::create_dir_all(parent)?;
    let from = parent.canonicalize()?;
    let to = target.canonicalize()?;
    make_link(&relative_path(&from, &to), link)?;
    Ok(())
}

pub struct ApplyContext<'a> {
    pub allowed: &'a Allowed,
    pub backups: &'a Path,
    pub now_ms: i64,
    pub discard: &'a dyn Fn(&Path) -> AppResult<()>,
}

fn written(outcome: WriteOutcome) -> AppResult<()> {
    match outcome {
        WriteOutcome::Saved { .. } => Ok(()),
        WriteOutcome::Conflict { .. } => {
            Err(AppError::msg("It changed after the review. Check again."))
        }
        WriteOutcome::Invalid { message, .. } => Err(AppError::msg(message)),
    }
}

fn apply_op(op: &Op, context: &ApplyContext) -> AppResult<()> {
    let path = Path::new(op.path());
    context.allowed.require(path)?;
    match op {
        Op::Create { text, .. } => written(files::write(
            path,
            text,
            MISSING,
            format_for(path),
            context.backups,
            context.now_ms,
        )?),
        Op::Edit { base, text, .. } => written(files::write(
            path,
            text,
            base,
            format_for(path),
            context.backups,
            context.now_ms,
        )?),
        Op::Link { target, .. } => link_skill(path, Path::new(target)),
        Op::Replace { target, .. } => {
            let meta = std::fs::symlink_metadata(path)?;
            if meta.file_type().is_symlink() || !meta.is_dir() {
                return Err(AppError::msg("It changed after the review. Check again."));
            }
            if !Path::new(target).join("SKILL.md").is_file() {
                return Err(AppError::msg("The shared skill is gone."));
            }
            (context.discard)(path)?;
            link_skill(path, Path::new(target))
        }
    }
}

pub fn apply(plan: &Plan, context: &ApplyContext) -> Vec<OpResult> {
    plan.ops
        .iter()
        .map(|op| OpResult {
            path: op.path().to_owned(),
            error: apply_op(op, context).err().map(|error| error.to_string()),
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::hub::registry::detected;

    struct Fixture {
        _dir: tempfile::TempDir,
        home: PathBuf,
    }

    fn fixture() -> Fixture {
        let dir = tempfile::tempdir().unwrap();
        let home = dir.path().canonicalize().unwrap();
        Fixture { _dir: dir, home }
    }

    impl Fixture {
        fn write(&self, relative: &str, text: &str) {
            let path = self.home.join(relative);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, text).unwrap();
        }

        fn skill(&self, relative: &str, name: &str) {
            self.write(
                &format!("{relative}/{name}/SKILL.md"),
                &format!("---\nname: {name}\ndescription: d\n---\n"),
            );
        }

        fn allowed(&self) -> Allowed {
            Allowed {
                files: Vec::new(),
                trees: vec![self.home.clone()],
                projects: Vec::new(),
            }
        }
    }

    fn kinds(report: &SyncReport) -> Vec<ProblemKind> {
        report.problems.iter().map(|problem| problem.kind).collect()
    }

    #[test]
    fn missing_links_copies_and_missing_main_are_found() {
        let f = fixture();
        f.skill(SHARED_SKILLS, "alpha");
        f.skill(SHARED_SKILLS, "beta");
        f.skill(".claude/skills", "beta");
        f.write(".claude/CLAUDE.md", "# Mine\n");
        std::fs::create_dir_all(f.home.join(".codex")).unwrap();
        let agents = detected(&f.home);
        let report = check(&f.home, &agents);
        assert_eq!(
            kinds(&report),
            vec![
                ProblemKind::SharedInstructionsMissing,
                ProblemKind::SkillsNotLinked,
                ProblemKind::SkillCopies
            ]
        );
        assert_eq!(report.problems[1].items[0].names, vec!["alpha"]);
        assert_eq!(report.problems[2].items[0].names, vec!["beta"]);
        assert_eq!(report.problems[0].source, Some(AgentId::Claude));
        assert_eq!(report.skills, Ratio { using: 1, of: 2 });
        let claude = report
            .agents
            .iter()
            .find(|row| row.id == AgentId::Claude)
            .unwrap();
        assert_eq!(claude.problems, 3);
    }

    #[test]
    fn nothing_is_written_until_the_plan_is_applied() {
        let f = fixture();
        f.skill(SHARED_SKILLS, "alpha");
        f.skill(".claude/skills", "alpha");
        f.write(".claude/CLAUDE.md", "# Mine\n");
        let agents = detected(&f.home);
        let plan = plan(
            &f.home,
            &agents,
            &[
                ProblemKind::SharedInstructionsMissing,
                ProblemKind::SkillCopies,
            ],
        );
        assert_eq!(plan.ops.len(), 2);
        assert!(!f.home.join(SHARED_MAIN).exists());
        assert!(!f.home.join(".claude/skills/alpha").is_symlink());

        let allowed = f.allowed();
        let trashed = std::cell::RefCell::new(Vec::new());
        let discard = |path: &Path| {
            trashed.borrow_mut().push(path.to_path_buf());
            std::fs::remove_dir_all(path).map_err(AppError::from)
        };
        let results = apply(
            &plan,
            &ApplyContext {
                allowed: &allowed,
                backups: &f.home.join("backups"),
                now_ms: 1,
                discard: &discard,
            },
        );
        assert!(
            results.iter().all(|result| result.error.is_none()),
            "{results:?}"
        );
        assert_eq!(
            std::fs::read_to_string(f.home.join(SHARED_MAIN)).unwrap(),
            "# Mine\n"
        );
        assert!(f.home.join(".claude/skills/alpha").is_symlink());
        assert_eq!(trashed.borrow().len(), 1);
        let after = check(&f.home, &agents);
        assert_eq!(kinds(&after), vec![ProblemKind::InstructionsNotShared]);
    }

    #[test]
    fn pointer_edit_is_refused_when_the_file_changed_after_review() {
        let f = fixture();
        f.write(SHARED_MAIN, "# Shared\n");
        f.write(".codex/AGENTS.md", "# Codex\n");
        let agents = detected(&f.home);
        let plan = plan(&f.home, &agents, &[ProblemKind::InstructionsNotShared]);
        let Op::Edit { diff, .. } = &plan.ops[0] else {
            panic!("expected an edit");
        };
        assert!(
            diff.iter()
                .any(|line| line.kind == LineKind::Add && line.text.contains(SHARED_MAIN))
        );
        f.write(".codex/AGENTS.md", "# Codex, edited\n");
        let allowed = f.allowed();
        let discard = |_: &Path| Ok(());
        let results = apply(
            &plan,
            &ApplyContext {
                allowed: &allowed,
                backups: &f.home.join("backups"),
                now_ms: 1,
                discard: &discard,
            },
        );
        assert!(results[0].error.is_some());
        assert_eq!(
            std::fs::read_to_string(f.home.join(".codex/AGENTS.md")).unwrap(),
            "# Codex, edited\n"
        );
    }

    #[test]
    fn a_write_outside_the_allowed_paths_is_refused() {
        let f = fixture();
        let plan = Plan {
            ops: vec![create_op(&f.home.join(".ssh/config"), "x".into(), None)],
            skipped: Vec::new(),
        };
        let allowed = Allowed {
            files: Vec::new(),
            trees: vec![f.home.join(SHARED_DIR)],
            projects: Vec::new(),
        };
        let discard = |_: &Path| Ok(());
        let results = apply(
            &plan,
            &ApplyContext {
                allowed: &allowed,
                backups: &f.home.join("backups"),
                now_ms: 1,
                discard: &discard,
            },
        );
        assert!(results[0].error.is_some());
        assert!(!f.home.join(".ssh/config").exists());
    }

    #[test]
    fn shared_mcp_servers_missing_from_an_agent_are_found_and_planned() {
        let f = fixture();
        f.write(
            SHARED_MCP,
            "{\"mcpServers\": {\"context7\": {\"type\": \"http\", \"url\": \"https://mcp.context7.com/mcp\"}}}",
        );
        f.write(".cursor/mcp.json", "{\"mcpServers\": {}}\n");
        f.write(
            ".codex/config.toml",
            "[mcp_servers.context7]\nurl = \"https://mcp.context7.com/mcp\"\n",
        );
        let agents = detected(&f.home);
        let report = check(&f.home, &agents);
        let missing = report
            .problems
            .iter()
            .find(|problem| problem.kind == ProblemKind::McpMissing)
            .unwrap();
        assert_eq!(missing.items.len(), 1);
        assert_eq!(missing.items[0].agent, AgentId::Cursor);
        let plan = plan(&f.home, &agents, &[ProblemKind::McpMissing]);
        assert_eq!(plan.ops.len(), 1);
        assert!(plan.ops[0].path().ends_with(".cursor/mcp.json"));
    }

    #[test]
    fn a_diff_shows_the_change_with_context() {
        let before = "a\nb\nc\nd\ne\nf\n";
        let after = "a\nb\nc\nd\nX\ne\nf\n";
        let kinds: Vec<LineKind> = diff(before, after).iter().map(|line| line.kind).collect();
        assert_eq!(
            kinds,
            vec![
                LineKind::Gap,
                LineKind::Same,
                LineKind::Same,
                LineKind::Add,
                LineKind::Same,
                LineKind::Same
            ]
        );
        assert!(
            diff("", "one\ntwo")
                .iter()
                .all(|line| line.kind == LineKind::Add)
        );
    }
}
