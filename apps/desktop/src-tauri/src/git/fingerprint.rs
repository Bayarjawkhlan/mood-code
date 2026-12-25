use std::path::Path;
use std::time::UNIX_EPOCH;

use super::snapshots::whole_tree;
use super::worktrees::{run, trimmed};
use crate::error::AppResult;

// Changes with every commit and file that a deleted worktree would take along, but for the files Git ignores. Null when
// the folder is not there.
pub(crate) fn fingerprint(worktree: &Path) -> AppResult<Option<String>> {
    if !worktree.is_dir() {
        return Ok(None);
    }
    let mut parts = vec![trimmed(
        worktree,
        &["rev-parse", "--verify", "HEAD^{commit}"],
    )?];
    let top = trimmed(worktree, &["rev-parse", "--show-toplevel"])?;
    let top = Path::new(&top);
    let whole = whole_tree(top)?;
    // Large new files are not in the tree, so their size and time stand for them.
    for path in whole.skipped {
        let meta = std::fs::symlink_metadata(top.join(&path))?;
        let modified = meta.modified()?.duration_since(UNIX_EPOCH);
        let nanos = modified.map_or(0, |since| since.as_nanos());
        parts.push(format!("{path}:{}:{nanos}", meta.len()));
    }
    // The tree holds a repository inside this one only as the commit it is on.
    for path in repositories_in(top, &whole.id)? {
        let inner = top.join(&path);
        if !inner.join(".git").exists() {
            continue;
        }
        let refs = run(
            &inner,
            &["for-each-ref", "--format=%(objectname) %(refname)"],
        )?;
        let files = fingerprint(&inner)?.unwrap_or_default();
        parts.push(format!("{path}:{refs}{files}"));
    }
    parts.push(whole.id);
    Ok(Some(parts.join("\n")))
}

fn repositories_in(top: &Path, tree: &str) -> AppResult<Vec<String>> {
    let entries = run(top, &["ls-tree", "-r", "-z", tree])?;
    Ok(entries
        .split('\0')
        .filter(|entry| entry.starts_with("160000 "))
        .filter_map(|entry| entry.split_once('\t'))
        .map(|(_, path)| path.to_string())
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn repo(dir: &Path) {
        std::fs::create_dir_all(dir).unwrap();
        run(dir, &["init", "-q", "-b", "main"]).unwrap();
        run(dir, &["config", "user.name", "Test"]).unwrap();
        run(dir, &["config", "user.email", "test@example.com"]).unwrap();
        std::fs::write(dir.join("a.txt"), "one\n").unwrap();
        run(dir, &["add", "-A"]).unwrap();
        run(dir, &["commit", "-q", "-m", "init"]).unwrap();
    }

    #[test]
    fn it_covers_the_files_and_branches_of_a_repository_inside() {
        let dir = tempfile::tempdir().unwrap();
        let outer = dir.path().join("outer");
        let inner = outer.join("inner");
        repo(&outer);
        repo(&inner);
        let clean = fingerprint(&outer).unwrap();
        assert_eq!(fingerprint(&outer).unwrap(), clean);
        std::fs::write(inner.join("new.txt"), "work\n").unwrap();
        let edited = fingerprint(&outer).unwrap();
        assert_ne!(edited, clean);
        run(&inner, &["branch", "side"]).unwrap();
        assert_ne!(fingerprint(&outer).unwrap(), edited);
    }
}
