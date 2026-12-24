use std::path::{Component, Path, PathBuf};

use crate::error::{AppError, AppResult};

pub const AGENTS_SKILLS: &str = ".agents/skills";
pub const CLAUDE_SKILLS: &str = ".claude/skills";

pub fn relative_path(from_dir: &Path, to: &Path) -> PathBuf {
    let from: Vec<Component> = from_dir.components().collect();
    let target: Vec<Component> = to.components().collect();
    let common = from
        .iter()
        .zip(target.iter())
        .take_while(|(a, b)| a == b)
        .count();
    let mut relative = PathBuf::new();
    for _ in common..from.len() {
        relative.push("..");
    }
    for part in &target[common..] {
        relative.push(part.as_os_str());
    }
    relative
}

fn exists(path: &Path) -> bool {
    std::fs::symlink_metadata(path).is_ok()
}

fn is_link(path: &Path) -> bool {
    std::fs::symlink_metadata(path).is_ok_and(|meta| meta.file_type().is_symlink())
}

#[derive(Debug, Clone)]
pub struct Layout {
    pub agents: PathBuf,
    pub claude: PathBuf,
}

impl Layout {
    pub fn of(base: &Path) -> Self {
        Self {
            agents: base.join(AGENTS_SKILLS),
            claude: base.join(CLAUDE_SKILLS),
        }
    }

    // A `.claude/skills` that is itself a link to `.agents/skills` already shows every skill to Claude.
    fn claude_is_agents(&self) -> bool {
        match (self.claude.canonicalize(), self.agents.canonicalize()) {
            (Ok(claude), Ok(agents)) => claude == agents,
            _ => false,
        }
    }

    pub fn is_taken(&self, name: &str) -> bool {
        exists(&self.agents.join(name)) || exists(&self.claude.join(name))
    }
}

fn copy_tree(from: &Path, to: &Path) -> std::io::Result<()> {
    std::fs::create_dir(to)?;
    for entry in std::fs::read_dir(from)? {
        let entry = entry?;
        let kind = entry.file_type()?;
        let target = to.join(entry.file_name());
        if kind.is_dir() {
            copy_tree(&entry.path(), &target)?;
        } else if kind.is_file() {
            crate::system::guarded::copy(entry.path(), &target)?;
        }
    }
    Ok(())
}

#[cfg(unix)]
fn make_link(target: &Path, link: &Path) -> std::io::Result<()> {
    std::os::unix::fs::symlink(target, link)
}

#[cfg(windows)]
fn make_link(target: &Path, link: &Path) -> std::io::Result<()> {
    std::os::windows::fs::symlink_dir(target, link)
}

fn remove_existing(path: &Path, discard: &dyn Fn(&Path) -> AppResult<()>) -> AppResult<()> {
    if is_link(path) {
        std::fs::remove_file(path)?;
    } else if exists(path) {
        discard(path)?;
    }
    Ok(())
}

// The real folder goes to `.agents/skills/<name>` and `.claude/skills/<name>` links to it with a relative path, so
// moving the project keeps the link working. `discard` takes what Replace removes (the Trash in the app).
pub fn install_skill(
    source: &Path,
    base: &Path,
    name: &str,
    replace: bool,
    discard: &dyn Fn(&Path) -> AppResult<()>,
) -> AppResult<()> {
    let layout = Layout::of(base);
    std::fs::create_dir_all(&layout.agents)?;
    let dest = layout.agents.join(name);
    let needs_link = !layout.claude_is_agents();
    let link = layout.claude.join(name);
    if !replace && (exists(&dest) || (needs_link && exists(&link))) {
        return Err(AppError::msg(format!("{name} is already installed there.")));
    }
    let staging = layout
        .agents
        .join(format!(".{name}.mood-tmp-{}", uuid::Uuid::new_v4()));
    if let Err(error) = copy_tree(source, &staging) {
        let _ = std::fs::remove_dir_all(&staging);
        return Err(AppError::msg(format!("Could not copy {name}: {error}")));
    }
    let placed = (|| {
        remove_existing(&dest, discard)?;
        std::fs::rename(&staging, &dest)?;
        AppResult::Ok(())
    })();
    if let Err(error) = placed {
        let _ = std::fs::remove_dir_all(&staging);
        return Err(error);
    }
    if needs_link {
        remove_existing(&link, discard)?;
        std::fs::create_dir_all(&layout.claude)?;
        let from = layout.claude.canonicalize()?;
        let to = dest.canonicalize()?;
        make_link(&relative_path(&from, &to), &link)?;
    }
    Ok(())
}

#[derive(Debug, Clone)]
pub struct DeleteUndo {
    pub dir: PathBuf,
    pub trashed: Option<PathBuf>,
    pub links: Vec<(PathBuf, PathBuf)>,
}

fn canonical_parent(path: &Path) -> Option<PathBuf> {
    path.parent()?.canonicalize().ok()
}

// Only a folder directly inside a Home or project skill folder, and only links that resolve to it, can be removed.
pub fn checked_delete(
    dir: &Path,
    links: &[PathBuf],
    roots: &[PathBuf],
) -> AppResult<(PathBuf, Vec<PathBuf>)> {
    let not_deletable = || AppError::msg("Only Home and project skills can be deleted.");
    let real = dir
        .canonicalize()
        .map_err(|_| AppError::msg("The skill’s folder no longer exists."))?;
    if real != dir || !canonical_parent(dir).is_some_and(|parent| roots.contains(&parent)) {
        return Err(not_deletable());
    }
    let mut checked = Vec::new();
    for link in links {
        if !is_link(link)
            || link.canonicalize().ok().as_deref() != Some(real.as_path())
            || !canonical_parent(link).is_some_and(|parent| roots.contains(&parent))
        {
            return Err(not_deletable());
        }
        checked.push(link.clone());
    }
    Ok((real, checked))
}

// The folder goes first: if the Trash refuses it, the links still work and nothing changed.
pub fn delete_skill(
    dir: &Path,
    links: &[PathBuf],
    trash: &dyn Fn(&Path) -> AppResult<Option<PathBuf>>,
) -> AppResult<DeleteUndo> {
    let trashed = trash(dir)?;
    let mut removed = Vec::new();
    for link in links {
        let target = std::fs::read_link(link)?;
        std::fs::remove_file(link)?;
        removed.push((link.clone(), target));
    }
    Ok(DeleteUndo {
        dir: dir.to_path_buf(),
        trashed,
        links: removed,
    })
}

pub fn undo_delete(undo: &DeleteUndo) -> AppResult<()> {
    let trashed = undo.trashed.as_ref().ok_or_else(|| {
        AppError::msg(
            "Mood Code doesn’t know where the Trash put it. Put it back from the Trash in Finder.",
        )
    })?;
    if exists(&undo.dir) {
        return Err(AppError::msg(format!(
            "{} exists again, so the skill was not put back.",
            undo.dir.display()
        )));
    }
    std::fs::rename(trashed, &undo.dir).map_err(|error| {
        AppError::msg(format!(
            "Could not put the skill back from the Trash: {error}"
        ))
    })?;
    for (link, target) in &undo.links {
        if !exists(link) {
            make_link(target, link)?;
        }
    }
    Ok(())
}

#[cfg(target_os = "macos")]
pub fn trash_with_location(path: &Path) -> AppResult<Option<PathBuf>> {
    use objc2_foundation::{NSFileManager, NSString, NSURL};
    let manager = NSFileManager::defaultManager();
    let url = NSURL::fileURLWithPath(&NSString::from_str(&path.to_string_lossy()));
    let mut resulting = None;
    manager
        .trashItemAtURL_resultingItemURL_error(&url, Some(&mut resulting))
        .map_err(|error| {
            AppError::msg(format!(
                "Could not move to the Trash: {}",
                error.localizedDescription()
            ))
        })?;
    Ok(resulting
        .and_then(|url| url.path())
        .map(|path| PathBuf::from(path.to_string())))
}

#[cfg(not(target_os = "macos"))]
pub fn trash_with_location(path: &Path) -> AppResult<Option<PathBuf>> {
    crate::workspace::fs::trash_context()
        .delete(path)
        .map_err(|error| AppError::msg(format!("Could not move to the Trash: {error}")))?;
    Ok(None)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp(name: &str) -> (tempfile::TempDir, PathBuf) {
        let dir = tempfile::Builder::new()
            .prefix(&format!("mood-code-skills-install-{name}-"))
            .tempdir()
            .unwrap();
        let path = dir.path().canonicalize().unwrap();
        (dir, path)
    }

    fn source(root: &Path, name: &str) -> PathBuf {
        let dir = root.join("download").join(name);
        std::fs::create_dir_all(dir.join("scripts")).unwrap();
        std::fs::write(
            dir.join("SKILL.md"),
            format!("---\nname: {name}\ndescription: x\n---\n"),
        )
        .unwrap();
        std::fs::write(dir.join("scripts/run.sh"), "echo").unwrap();
        dir
    }

    fn remove(path: &Path) -> AppResult<()> {
        if path.is_dir() {
            std::fs::remove_dir_all(path)?;
        } else {
            std::fs::remove_file(path)?;
        }
        Ok(())
    }

    #[test]
    fn relative_path_climbs_to_the_common_folder() {
        assert_eq!(
            relative_path(
                Path::new("/p/.claude/skills"),
                Path::new("/p/.agents/skills/pdf")
            ),
            PathBuf::from("../../.agents/skills/pdf")
        );
        assert_eq!(
            relative_path(Path::new("/a/b"), Path::new("/a/b/c")),
            PathBuf::from("c")
        );
    }

    #[test]
    fn install_puts_the_folder_in_agents_and_a_relative_link_in_claude() {
        let (_guard, root) = temp("fresh");
        let base = root.join("web");
        std::fs::create_dir_all(&base).unwrap();
        install_skill(&source(&root, "pdf"), &base, "pdf", false, &remove).unwrap();
        let dest = base.join(".agents/skills/pdf");
        assert!(dest.join("scripts/run.sh").is_file());
        let link = base.join(".claude/skills/pdf");
        assert_eq!(
            std::fs::read_link(&link).unwrap(),
            PathBuf::from("../../.agents/skills/pdf")
        );
        assert_eq!(link.canonicalize().unwrap(), dest);
        let leftovers: Vec<_> = std::fs::read_dir(base.join(".agents/skills"))
            .unwrap()
            .filter_map(Result::ok)
            .filter(|entry| entry.file_name().to_string_lossy().starts_with('.'))
            .collect();
        assert!(leftovers.is_empty());
    }

    #[test]
    fn install_makes_no_link_when_claude_skills_links_to_agents_skills() {
        let (_guard, root) = temp("shared");
        let base = root.join("repo");
        std::fs::create_dir_all(base.join(".agents/skills")).unwrap();
        std::fs::create_dir_all(base.join(".claude")).unwrap();
        make_link(Path::new("../.agents/skills"), &base.join(".claude/skills")).unwrap();
        install_skill(&source(&root, "pdf"), &base, "pdf", false, &remove).unwrap();
        assert!(!is_link(&base.join(".agents/skills/pdf")));
        assert!(base.join(".claude/skills/pdf/SKILL.md").is_file());
    }

    #[test]
    fn install_refuses_a_taken_name_unless_replacing() {
        let (_guard, root) = temp("taken");
        let base = root.join("home");
        let old = base.join(".claude/skills/pdf");
        std::fs::create_dir_all(&old).unwrap();
        std::fs::write(old.join("old.txt"), "old").unwrap();
        let layout = Layout::of(&base);
        assert!(layout.is_taken("pdf"));
        let from = source(&root, "pdf");
        assert!(install_skill(&from, &base, "pdf", false, &remove).is_err());
        assert!(old.join("old.txt").is_file());
        assert!(!base.join(".agents/skills/pdf").exists());
        install_skill(&from, &base, "pdf", true, &remove).unwrap();
        assert!(is_link(&old));
        assert!(!base.join(".claude/skills/pdf/old.txt").exists());
    }

    #[test]
    fn delete_checks_roots_and_undo_restores_folder_and_links() {
        let (_guard, root) = temp("delete");
        let base = root.join("home");
        std::fs::create_dir_all(&base).unwrap();
        install_skill(&source(&root, "pdf"), &base, "pdf", false, &remove).unwrap();
        let dir = base.join(".agents/skills/pdf");
        let link = base.join(".claude/skills/pdf");
        let roots = vec![base.join(".agents/skills"), base.join(".claude/skills")];

        assert!(checked_delete(&root.join("download/pdf"), &[], &roots).is_err());
        assert!(checked_delete(&dir, &[root.join("download/pdf/SKILL.md")], &roots).is_err());

        let (real, links) = checked_delete(&dir, std::slice::from_ref(&link), &roots).unwrap();
        let bin = root.join("bin");
        std::fs::create_dir_all(&bin).unwrap();
        let trashed = bin.join("pdf");
        let trash = |path: &Path| -> AppResult<Option<PathBuf>> {
            std::fs::rename(path, &trashed)?;
            Ok(Some(trashed.clone()))
        };
        let undo = delete_skill(&real, &links, &trash).unwrap();
        assert!(!exists(&dir) && !exists(&link));

        undo_delete(&undo).unwrap();
        assert!(dir.join("SKILL.md").is_file());
        assert_eq!(link.canonicalize().unwrap(), dir);
    }
}
