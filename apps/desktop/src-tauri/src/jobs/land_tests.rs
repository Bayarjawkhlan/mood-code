use super::super::repo::testing::*;
use super::super::work::{Committed, commit, start};
use super::*;

const MAIN: &str = "main";

fn status(dir: &Path) -> String {
    repo_line(dir, &["status", "--porcelain", "--untracked-files=all"])
}

// A job with one commit, and that commit.
fn job_with(repo: &Repo, name: &str, base: &str, files: &[(&str, &str)]) -> (PathBuf, String) {
    let dir = repo.job(name, base);
    write(&dir, files);
    commit_all(&dir, name);
    let tip = repo.tip(&format!("job/{name}"));
    (dir, tip)
}

fn land_tip(repo: &Repo, target: &str, commit: &str) -> Moved {
    let from = repo.tip(target);
    land(&repo.root(), target, &from, commit, None, "test").unwrap()
}

fn blocked(repo: &Repo, commit: &str) -> Obstacle {
    let before = (repo.tip(MAIN), status(&repo.root()));
    let Moved::Blocked { obstacle } = land_tip(repo, MAIN, commit) else {
        panic!("it moved");
    };
    assert_eq!((repo.tip(MAIN), status(&repo.root())), before);
    obstacle
}

#[test]
fn a_clean_checkout_comes_along_with_its_branch() {
    let repo = Repo::new(&[
        ("a.txt", "1\n"),
        ("old/b.txt", "b\n"),
        (".gitignore", "*.log\n"),
    ]);
    let dir = repo.job("x", MAIN);
    write(&dir, &[("a.txt", "2\n"), ("new/c.txt", "c\n")]);
    std::fs::remove_file(dir.join("old/b.txt")).unwrap();
    commit_all(&dir, "x");
    write(&repo.root(), &[("mine.log", "mine")]);
    let tip = repo.tip("job/x");
    assert_eq!(
        land_tip(&repo, MAIN, &tip),
        Moved::Done {
            commit: tip.clone()
        }
    );
    assert_eq!(repo.tip(MAIN), tip);
    let root = repo.root();
    assert_eq!(status(&root), "");
    assert_eq!(read(&root, "a.txt").as_deref(), Some("2\n"));
    assert_eq!(read(&root, "new/c.txt").as_deref(), Some("c\n"));
    assert_eq!(read(&root, "old/b.txt"), None);
    assert_eq!(read(&root, "mine.log").as_deref(), Some("mine"));
    assert_eq!(land_tip(&repo, MAIN, &tip), Moved::Already { commit: tip });
}

#[test]
fn a_checkout_with_changes_is_left_alone() {
    let repo = Repo::new(&[("a.txt", "1\n"), ("b.txt", "1\n")]);
    let (_, tip) = job_with(&repo, "x", MAIN, &[("a.txt", "2\n")]);
    let root = repo.root();
    write(&root, &[("b.txt", "mine\n")]);
    assert!(
        matches!(blocked(&repo, &tip), Obstacle::Changes { paths, count: 1, .. } if paths == ["b.txt"])
    );
    repo.git(&["add", "b.txt"]);
    assert!(matches!(blocked(&repo, &tip), Obstacle::Changes { .. }));
    repo.git(&["reset", "-q", "--hard"]);
    write(&root, &[("c.txt", "new\n")]);
    assert!(matches!(blocked(&repo, &tip), Obstacle::Changes { paths, .. } if paths == ["c.txt"]));
    assert_eq!(read(&root, "c.txt").as_deref(), Some("new\n"));
}

#[test]
fn a_merge_a_rebase_or_a_lock_in_the_checkout_stops_it() {
    let repo = Repo::new(&[("a.txt", "1\n")]);
    let (_, tip) = job_with(&repo, "x", MAIN, &[("b.txt", "2\n")]);
    let root = repo.root();
    repo.git(&["checkout", "-q", "-b", "side"]);
    write(&root, &[("a.txt", "side\n")]);
    commit_all(&root, "side");
    repo.git(&["checkout", "-q", MAIN]);
    write(&root, &[("a.txt", "main\n")]);
    commit_all(&root, "main");
    let dir = repo.job("y", MAIN);
    merge_into(&dir, &tip, "job/x", "job/y").unwrap();
    let tip = repo.tip("job/y");

    assert!(run(&root, &["merge", "side"]).is_err());
    assert!(matches!(
        blocked(&repo, &tip),
        Obstacle::Operation {
            operation: Operation::Merge,
            ..
        }
    ));
    repo.git(&["merge", "--abort"]);
    // HEAD is detached now, and yet the rebase will write to main in the end.
    assert!(run(&root, &["rebase", "side"]).is_err());
    assert!(matches!(
        blocked(&repo, &tip),
        Obstacle::Operation {
            operation: Operation::Rebase,
            ..
        }
    ));
    repo.git(&["rebase", "--abort"]);
    std::fs::write(root.join(".git/index.lock"), "").unwrap();
    assert!(matches!(blocked(&repo, &tip), Obstacle::Locked { .. }));
    std::fs::remove_file(root.join(".git/index.lock")).unwrap();
    assert!(matches!(land_tip(&repo, MAIN, &tip), Moved::Done { .. }));
}

#[test]
fn another_branch_or_no_branch_checked_out_is_not_touched() {
    for checkout in [
        vec!["checkout", "-q", "-b", "side"],
        vec!["checkout", "-q", "--detach"],
    ] {
        let repo = Repo::new(&[("a.txt", "1\n")]);
        let (_, tip) = job_with(&repo, "x", MAIN, &[("a.txt", "2\n")]);
        repo.git(&checkout);
        write(&repo.root(), &[("a.txt", "mine\n")]);
        let head = repo.git(&["rev-parse", "HEAD"]);
        assert!(matches!(land_tip(&repo, MAIN, &tip), Moved::Done { .. }));
        assert_eq!(repo.tip(MAIN), tip);
        assert_eq!(repo.git(&["rev-parse", "HEAD"]), head);
        assert_eq!(read(&repo.root(), "a.txt").as_deref(), Some("mine\n"));
    }
}

#[test]
fn files_git_keeps_quiet_about_are_never_written_over() {
    let repo = Repo::new(&[
        ("a.txt", "1\n"),
        (".gitignore", "*.env\ncache\n"),
        ("k/x", "x\n"),
    ]);
    let root = repo.root();
    let (_, tip) = job_with(&repo, "x", MAIN, &[("a.txt", "2\n")]);
    for flag in ["assume-unchanged", "skip-worktree"] {
        repo.git(&["update-index", &format!("--{flag}"), "a.txt"]);
        write(&root, &[("a.txt", "mine\n")]);
        assert_eq!(status(&root), "");
        assert!(
            matches!(blocked(&repo, &tip), Obstacle::InTheWay { paths, .. } if paths == ["a.txt"])
        );
        assert_eq!(read(&root, "a.txt").as_deref(), Some("mine\n"));
        repo.git(&["update-index", &format!("--no-{flag}"), "a.txt"]);
        write(&root, &[("a.txt", "1\n")]);
    }

    let dir = repo.job("y", MAIN);
    write(&dir, &[("my.env", "theirs\n"), ("cache/a", "a\n")]);
    repo_line(&dir, &["add", "-f", "my.env", "cache/a"]);
    commit_all(&dir, "y");
    write(&root, &[("my.env", "mine\n"), ("cache", "mine\n")]);
    assert_eq!(status(&root), "");
    let Obstacle::InTheWay { mut paths, .. } = blocked(&repo, &repo.tip("job/y")) else {
        panic!("another obstacle");
    };
    paths.sort();
    assert_eq!(paths, ["cache", "my.env"]);
    assert_eq!(read(&root, "my.env").as_deref(), Some("mine\n"));

    // A folder becomes a file while an ignored file is still in it.
    let dir = repo.job("z", MAIN);
    std::fs::remove_dir_all(dir.join("k")).unwrap();
    write(&dir, &[("k", "file\n")]);
    commit_all(&dir, "z");
    let tip = repo.tip("job/z");
    write(&root, &[("k/my.env", "mine\n")]);
    assert!(matches!(blocked(&repo, &tip), Obstacle::InTheWay { paths, .. } if paths == ["k"]));
    std::fs::remove_file(root.join("k/my.env")).unwrap();
    assert!(matches!(land_tip(&repo, MAIN, &tip), Moved::Done { .. }));
    assert_eq!(read(&root, "k").as_deref(), Some("file\n"));
    assert_eq!(status(&root), "");
}

#[test]
fn a_name_that_only_changes_its_case_lands() {
    let repo = Repo::new(&[("readme.md", "hi\n"), ("src/one.ts", "1\n")]);
    let dir = repo.job("x", MAIN);
    repo_line(&dir, &["mv", "-f", "readme.md", "README.md"]);
    commit_all(&dir, "x");
    let tip = repo.tip("job/x");
    assert!(matches!(land_tip(&repo, MAIN, &tip), Moved::Done { .. }));
    assert_eq!(status(&repo.root()), "");
    let names: Vec<_> = std::fs::read_dir(repo.root())
        .unwrap()
        .map(|entry| entry.unwrap().file_name().into_string().unwrap())
        .filter(|name| name.eq_ignore_ascii_case("readme.md"))
        .collect();
    assert_eq!(names, ["README.md"]);
}

#[test]
fn two_names_that_differ_only_in_case_do_not_reach_a_disk_that_ignores_it() {
    let repo = Repo::new(&[("a.txt", "1\n")]);
    if repo::config(&repo.root(), "core.ignorecase").as_deref() != Some("true") {
        return;
    }
    let dir = repo.job("x", MAIN);
    let blob = repo_line(&dir, &["hash-object", "-w", "a.txt"]);
    repo_line(
        &dir,
        &[
            "update-index",
            "--add",
            "--cacheinfo",
            &format!("100644,{blob},A.TXT"),
        ],
    );
    repo_line(&dir, &["commit", "-q", "-m", "x"]);
    assert!(matches!(
        blocked(&repo, &repo.tip("job/x")),
        Obstacle::SameName { .. }
    ));
}

#[test]
fn a_changed_submodule_is_left_to_the_owner() {
    let other = Repo::new(&[("s.txt", "s\n")]);
    let repo = Repo::new(&[("a.txt", "1\n")]);
    let dir = repo.job("x", MAIN);
    let url = other.root();
    repo_line(
        &dir,
        &[
            "-c",
            "protocol.file.allow=always",
            "submodule",
            "add",
            "-q",
            url.to_str().unwrap(),
            "sub",
        ],
    );
    commit_all(&dir, "x");
    assert!(matches!(
        blocked(&repo, &repo.tip("job/x")),
        Obstacle::Submodule { .. }
    ));
}

#[test]
fn a_target_that_moved_or_other_files_than_the_checked_ones_do_not_land() {
    let repo = Repo::new(&[("a.txt", "1\n")]);
    let (_, tip) = job_with(&repo, "x", MAIN, &[("b.txt", "2\n")]);
    let seen = repo.tip(MAIN);
    let root = repo.root();
    let error = land(&root, MAIN, &seen, &tip, Some(&seen), "test").unwrap_err();
    assert!(error.to_string().contains("not the ones that were checked"));
    write(&root, &[("a.txt", "3\n")]);
    commit_all(&root, "owner");
    let now = repo.tip(MAIN);
    let moved = land(&root, MAIN, &seen, &tip, None, "test").unwrap();
    assert_eq!(
        moved,
        Moved::Elsewhere {
            commit: Some(now.clone())
        }
    );
    let error = land(&root, MAIN, &now, &tip, None, "test").unwrap_err();
    assert!(error.to_string().contains("does not hold everything"));
    assert_eq!(repo.tip(MAIN), now);
}

#[test]
fn an_old_base_is_merged_into_the_job_and_nowhere_else() {
    let repo = Repo::new(&[("a.txt", "1\n")]);
    let (dir, _) = job_with(&repo, "x", MAIN, &[("b.txt", "2\n")]);
    let root = repo.root();
    write(&root, &[("a.txt", "3\n")]);
    commit_all(&root, "owner");
    let onto = repo.tip(MAIN);
    let seen = look(&root, Some(&dir), "job/x", MAIN, None, None).unwrap();
    assert_eq!((seen.behind, seen.ahead, seen.conflicts.len()), (1, 1, 0));
    assert!(!seen.is_landed && seen.obstacle.is_none() && seen.uncommitted == Some(0));
    let Updated::Done { commit, tree } = update(&dir, "job/x", MAIN, &onto).unwrap() else {
        panic!("not merged");
    };
    assert_eq!(repo.tip(MAIN), onto);
    let said = repo.git(&["log", "-1", "--format=%an|%B", "job/x"]);
    assert_eq!(said, "Owner|Merge branch 'main' into job/x");
    let moved = land(&root, MAIN, &onto, &commit, Some(&tree), "test").unwrap();
    assert_eq!(moved, Moved::Done { commit });
    assert!(
        look(&root, Some(&dir), "job/x", MAIN, None, None)
            .unwrap()
            .is_landed
    );
}

#[test]
fn a_conflict_or_a_failing_hook_leaves_the_job_as_it_was() {
    let repo = Repo::new(&[("a.txt", "1\n")]);
    let (dir, tip) = job_with(&repo, "x", MAIN, &[("a.txt", "job\n")]);
    let (other, before) = job_with(&repo, "y", MAIN, &[("b.txt", "job\n")]);
    let root = repo.root();
    write(&root, &[("a.txt", "owner\n")]);
    commit_all(&root, "owner");
    let onto = repo.tip(MAIN);
    assert_eq!(
        look(&root, Some(&dir), "job/x", MAIN, None, None)
            .unwrap()
            .conflicts,
        ["a.txt"]
    );
    let updated = update(&dir, "job/x", MAIN, &onto).unwrap();
    assert_eq!(
        updated,
        Updated::Conflict {
            files: vec!["a.txt".into()]
        }
    );
    assert_eq!((repo.tip("job/x"), status(&dir)), (tip, String::new()));

    repo.hook("commit-msg", "echo 'no merges please'; exit 1");
    let updated = update(&other, "job/y", MAIN, &onto).unwrap();
    assert!(
        matches!(updated, Updated::HookFailed { output } if output.contains("no merges please"))
    );
    assert_eq!((repo.tip("job/y"), status(&other)), (before, String::new()));
    assert_eq!(repo.tip(MAIN), onto);
}

// A job that changes, adds and removes a file.
fn job_of_all_kinds(repo: &Repo) -> (String, String) {
    let dir = repo.job("x", MAIN);
    write(&dir, &[("a.txt", "2\n"), ("new/b.txt", "2\n")]);
    std::fs::remove_file(dir.join("gone.txt")).unwrap();
    commit_all(&dir, "x");
    (repo.tip(MAIN), repo.tip("job/x"))
}

const THREE: &[(&str, &str)] = &[("a.txt", "1\n"), ("gone.txt", "1\n"), ("z.txt", "1\n")];

#[test]
fn a_cut_off_move_is_never_carried_on() {
    let repo = Repo::new(THREE);
    let root = repo.root();
    let (from, tip) = job_of_all_kinds(&repo);
    assert_eq!(recover(&root, MAIN, &from, &tip).unwrap(), nothing(&[]));
    begin(&root, &from, &tip);
    repo.git(&["read-tree", "-m", "-u", &from, &tip]);
    // The owner went on meanwhile, not knowing.
    write(&root, &[("z.txt", "mine\n"), ("mine.txt", "mine\n")]);
    repo.git(&["add", "mine.txt"]);
    assert_eq!(
        recover(&root, MAIN, &from, &tip).unwrap(),
        nothing(&["a.txt", "gone.txt", "new/b.txt"])
    );
    assert_eq!(repo.tip(MAIN), from);
    assert_eq!(status(&root), "A  mine.txt\n M z.txt");
    assert_eq!(recover(&root, MAIN, &from, &tip).unwrap(), nothing(&[]));

    repo.git(&["update-ref", "refs/heads/main", &tip]);
    let done = Recovered::Done { commit: tip };
    assert_eq!(recover(&root, MAIN, &from, &repo.tip(MAIN)).unwrap(), done);
}

fn begin(dir: &Path, from: &str, to: &str) {
    mend::write_mark(&repo::git_dir(dir).unwrap(), from, to).unwrap();
}

fn has_mark(dir: &Path) -> bool {
    repo::git_dir(dir).unwrap().join("mood-code-move").exists()
}

fn nothing(restored: &[&str]) -> Recovered {
    let restored = restored.iter().map(ToString::to_string).collect();
    Recovered::Nothing { restored }
}

#[test]
fn a_cut_off_move_with_some_of_its_files_is_taken_back() {
    let repo = Repo::new(THREE);
    let root = repo.root();
    let (from, tip) = job_of_all_kinds(&repo);
    begin(&root, &from, &tip);
    write(&root, &[("a.txt", "2\n"), ("new/b.txt", "2\n")]);
    std::fs::remove_file(root.join("gone.txt")).unwrap();
    std::fs::write(root.join(".git/index.lock"), "").unwrap();
    assert!(matches!(
        recover(&root, MAIN, &from, &tip).unwrap(),
        Recovered::Blocked {
            obstacle: Obstacle::Locked { .. }
        }
    ));
    std::fs::remove_file(root.join(".git/index.lock")).unwrap();
    assert_eq!(
        recover(&root, MAIN, &from, &tip).unwrap(),
        nothing(&["a.txt", "gone.txt", "new/b.txt"])
    );
    assert_eq!(
        (repo.tip(MAIN), status(&root)),
        (from.clone(), String::new())
    );
    assert!(!root.join("new").exists() && !has_mark(&root));

    begin(&root, &from, &tip);
    write(&root, &[("a.txt", "mine\n"), ("new/b.txt", "2\n")]);
    let Recovered::Left { paths, .. } = recover(&root, MAIN, &from, &tip).unwrap() else {
        panic!("the owner's file was not named");
    };
    assert_eq!(paths, ["a.txt"]);
    assert_eq!(read(&root, "a.txt").as_deref(), Some("mine\n"));
}

#[cfg(unix)]
#[test]
fn taking_back_never_goes_through_a_link() {
    use std::os::unix::fs::symlink;
    let repo = Repo::new(&[("v1/x", "1\n"), ("a.txt", "1\n")]);
    let root = repo.root();
    let current = root.join("current");
    let commit = || {
        repo.git(&["add", "-A"]);
        repo.git(&["commit", "-q", "-m", "test"]);
        repo.git(&["rev-parse", "HEAD"]).trim().to_string()
    };
    symlink("v1", &current).unwrap();
    let from = commit();
    repo.git(&["checkout", "-q", "-b", "job"]);
    std::fs::remove_file(&current).unwrap();
    write(&root, &[("current/x", "1\n"), ("a.txt", "2\n")]);
    let tip = commit();
    repo.git(&["checkout", "-q", "main"]);
    let is_as_before = || {
        std::fs::read_link(&current).unwrap() == Path::new("v1")
            && read(&root, "v1/x").as_deref() == Some("1\n")
            && status(&root).is_empty()
    };

    begin(&root, &from, &tip);
    write(&root, &[("a.txt", "2\n")]);
    assert_eq!(
        recover(&root, MAIN, &from, &tip).unwrap(),
        nothing(&["a.txt"])
    );
    assert!(is_as_before());

    begin(&root, &from, &tip);
    std::fs::remove_file(&current).unwrap();
    write(&root, &[("current/x", "1\n")]);
    assert_eq!(
        recover(&root, MAIN, &from, &tip).unwrap(),
        nothing(&["current", "current/x"])
    );
    assert!(is_as_before());

    land(&root, MAIN, &from, &tip, None, "test").unwrap();
    assert!(current.join("x").exists() && !current.is_symlink());
    begin(&root, &tip, &from);
    std::fs::remove_dir_all(&current).unwrap();
    symlink("v1", &current).unwrap();
    assert_eq!(
        recover(&root, MAIN, &tip, &from).unwrap(),
        nothing(&["current", "current/x"])
    );
    assert!(!current.is_symlink() && status(&root).is_empty());

    begin(&root, &tip, &from);
    std::fs::remove_dir_all(&current).unwrap();
    symlink("a.txt", &current).unwrap();
    let Recovered::Left { paths, .. } = recover(&root, MAIN, &tip, &from).unwrap() else {
        panic!("the owner's link was not named");
    };
    assert_eq!(paths, ["current", "current/x"]);
    assert_eq!(std::fs::read_link(&current).unwrap(), Path::new("a.txt"));
}

#[test]
fn a_cut_off_undo_is_never_carried_on() {
    let repo = Repo::new(THREE);
    let root = repo.root();
    let (from, tip) = job_of_all_kinds(&repo);
    land(&root, MAIN, &from, &tip, None, "test").unwrap();
    for has_index in [true, false] {
        begin(&root, &tip, &from);
        repo.git(&["read-tree", "-m", "-u", &tip, &from]);
        if !has_index {
            repo.git(&["read-tree", &tip]);
        }
        assert_eq!(
            recover(&root, MAIN, &tip, &from).unwrap(),
            nothing(&["a.txt", "gone.txt", "new/b.txt"])
        );
        assert_eq!(
            (repo.tip(MAIN), status(&root)),
            (tip.clone(), String::new())
        );
    }
    undo(&root, MAIN, &from, &tip, &[]).unwrap();
    let done = Recovered::Done {
        commit: from.clone(),
    };
    assert_eq!(recover(&root, MAIN, &tip, &from).unwrap(), done);
}

fn is_case_ignored(repo: &Repo) -> bool {
    repo.root().join("A.TXT").exists()
}

fn names(dir: &Path) -> Vec<String> {
    let mut found: Vec<String> = std::fs::read_dir(dir)
        .unwrap()
        .map(|entry| entry.unwrap().file_name().into_string().unwrap())
        .filter(|name| name.to_lowercase().starts_with("readme"))
        .collect();
    found.sort();
    found
}

fn write_later(dir: &Path, path: &str, text: &str) {
    write(dir, &[(path, text)]);
    let file = std::fs::File::options()
        .write(true)
        .open(dir.join(path))
        .unwrap();
    file.set_modified(std::time::SystemTime::now() + std::time::Duration::from_secs(60))
        .unwrap();
}

#[test]
fn nothing_is_taken_back_that_the_move_did_not_write() {
    let repo = Repo::new(THREE);
    let root = repo.root();
    let (from, tip) = job_of_all_kinds(&repo);
    let by_hand = |dir: &Path| {
        write_later(dir, "a.txt", "2\n");
        write_later(dir, "new/b.txt", "2\n");
        std::fs::remove_file(dir.join("gone.txt")).unwrap();
        status(dir)
    };
    let before = by_hand(&root);
    assert_eq!(recover(&root, MAIN, &from, &tip).unwrap(), nothing(&[]));
    begin(&root, &tip, &from);
    assert_eq!(recover(&root, MAIN, &from, &tip).unwrap(), nothing(&[]));
    assert_eq!(status(&root), before);

    begin(&root, &from, &tip);
    let Recovered::Left {
        paths, restored, ..
    } = recover(&root, MAIN, &from, &tip).unwrap()
    else {
        panic!("the owner's files were not named");
    };
    assert_eq!(paths, ["a.txt", "gone.txt", "new/b.txt"]);
    assert_eq!(restored, Vec::<String>::new());
    assert_eq!(status(&root), before);
}

#[test]
fn a_mark_stands_only_while_a_move_writes() {
    let repo = Repo::new(THREE);
    let root = repo.root();
    let (from, tip) = job_of_all_kinds(&repo);
    land(&root, MAIN, &from, &tip, None, "test").unwrap();
    assert!(!has_mark(&root));
    undo(&root, MAIN, &from, &tip, &[]).unwrap();
    assert!(!has_mark(&root));
    let git_dir = repo::git_dir(&root).unwrap();
    let mark = Mark::new(git_dir.clone(), &from, &tip).unwrap();
    let first = mend::wrote_until(&git_dir, &from, &tip).unwrap();
    std::thread::sleep(std::time::Duration::from_millis(1200));
    assert!(mend::wrote_until(&git_dir, &from, &tip).unwrap() > first);
    drop(mark);
    assert!(!has_mark(&root));
}

#[test]
fn a_file_that_only_changes_its_case_is_never_lost() {
    for new_text in ["1\n", "2\n"] {
        let mut files = THREE.to_vec();
        files.extend([
            ("readme.md", "1\n"),
            (".gitattributes", "*.big filter=big\n"),
        ]);
        let repo = Repo::new(&files);
        if !is_case_ignored(&repo) {
            return;
        }
        let root = repo.root();
        let dir = repo.job("x", MAIN);
        repo_line(&dir, &["mv", "readme.md", "README.md"]);
        write(&dir, &[("README.md", new_text)]);
        commit_all(&dir, "x");
        let (from, tip) = (repo.tip(MAIN), repo.tip("job/x"));
        let expect_old = || {
            assert_eq!(names(&root), ["readme.md"]);
            assert_eq!(read(&root, "readme.md").as_deref(), Some("1\n"));
            assert_eq!(
                (repo.tip(MAIN), status(&root)),
                (from.clone(), String::new())
            );
        };
        // Dead before the first file.
        write(&root, &[("mine.txt", "mine\n")]);
        begin(&root, &from, &tip);
        assert_eq!(recover(&root, MAIN, &from, &tip).unwrap(), nothing(&[]));
        std::fs::remove_file(root.join("mine.txt")).unwrap();
        expect_old();
        // Dead with every file written.
        begin(&root, &from, &tip);
        repo.git(&["read-tree", "-m", "-u", &from, &tip]);
        assert_eq!(names(&root), ["README.md"]);
        assert_eq!(
            recover(&root, MAIN, &from, &tip).unwrap(),
            nothing(&["readme.md"])
        );
        expect_old();
        // Dead between the two names.
        begin(&root, &from, &tip);
        std::fs::remove_file(root.join("readme.md")).unwrap();
        assert_eq!(
            recover(&root, MAIN, &from, &tip).unwrap(),
            nothing(&["readme.md"])
        );
        expect_old();
        // Git itself gives up on another file.
        write(&dir, &[("m.big", "2\n")]);
        commit_all(&dir, "big");
        break_filter(&repo);
        assert!(land(&root, MAIN, &from, &repo.tip("job/x"), None, "test").is_err());
        expect_old();
    }
}

fn break_filter(repo: &Repo) {
    repo.git(&["config", "filter.big.clean", "cat"]);
    repo.git(&["config", "filter.big.smudge", "false"]);
    repo.git(&["config", "filter.big.required", "true"]);
}

#[test]
fn a_checkout_that_fails_halfway_is_put_back() {
    let mut files = THREE.to_vec();
    files.push((".gitattributes", "*.big filter=big\n"));
    let repo = Repo::new(&files);
    let root = repo.root();
    let dir = repo.job("x", MAIN);
    write(
        &dir,
        &[("a.txt", "2\n"), ("b.txt", "2\n"), ("m.big", "2\n")],
    );
    std::fs::remove_file(dir.join("gone.txt")).unwrap();
    commit_all(&dir, "x");
    let (from, tip) = (repo.tip(MAIN), repo.tip("job/x"));
    break_filter(&repo);
    assert!(land(&root, MAIN, &from, &tip, None, "test").is_err());
    assert_eq!((repo.tip(MAIN), status(&root)), (from, String::new()));
    assert_eq!(read(&root, "a.txt").as_deref(), Some("1\n"));
}

#[test]
fn a_file_that_cannot_be_put_back_is_named() {
    let mut files = THREE.to_vec();
    files.extend([(".gitattributes", "*.big filter=big\n"), ("m.big", "1\n")]);
    let repo = Repo::new(&files);
    let root = repo.root();
    let (_, tip) = job_with(&repo, "x", MAIN, &[("a.txt", "2\n"), ("m.big", "2\n")]);
    let from = repo.tip(MAIN);
    break_filter(&repo);
    let moved = land(&root, MAIN, &from, &tip, None, "test").unwrap();
    assert!(matches!(moved, Moved::Left { paths, .. } if paths == ["m.big"]));
    assert_eq!(repo.tip(MAIN), from);
    assert_eq!(read(&root, "a.txt").as_deref(), Some("1\n"));
}

#[test]
fn a_job_that_began_on_work_the_target_does_not_have_is_not_current() {
    let repo = Repo::new(&[("a.txt", "1\n")]);
    let root = repo.root();
    let before = repo.tip(MAIN);
    let (_, first) = job_with(&repo, "x", MAIN, &[("x.txt", "x\n")]);
    land_tip(&repo, MAIN, &first);
    let (_, second) = job_with(&repo, "y", MAIN, &[("y.txt", "y\n")]);
    let seen = |start: &str| {
        let look = look(&root, None, "job/y", MAIN, Some(start), None).unwrap();
        (look.is_start_current, look.foreign)
    };
    assert_eq!(seen(&first), (true, 0));
    undo(&root, MAIN, &before, &first, &[]).unwrap();
    assert_eq!(seen(&first), (false, 1));
    assert_eq!(seen(&before), (true, 0));
    land_tip(&repo, MAIN, &second);
}

#[test]
fn the_owners_worktrees_on_another_disk_stay_known() {
    let repo = Repo::new(&[("a.txt", "1\n")]);
    let root = repo.root();
    let away = repo.job("away", MAIN);
    std::fs::rename(&away, away.with_extension("unmounted")).unwrap();
    let (_, tip) = job_with(&repo, "x", MAIN, &[("x.txt", "x\n")]);
    start_branch(&root, "landing", MAIN).unwrap();
    land_tip(&repo, "landing", &tip);
    write(&root, &[("a.txt", "2\n")]);
    commit_all(&root, "owner");
    let place = root.parent().unwrap().join("merges/p");
    for _ in 0..2 {
        refresh_branch(&root, &place, "landing", MAIN).unwrap();
        write(&root, &[("a.txt", &format!("{}\n", repo.tip(MAIN)))]);
        commit_all(&root, "owner again");
        // Its folder was removed by hand, and Git still lists it.
        let folder = place.to_str().unwrap();
        repo.git(&["worktree", "add", "-q", "--detach", folder, &tip]);
        std::fs::remove_dir_all(&place).unwrap();
    }
    refresh_branch(&root, &place, "landing", MAIN).unwrap();
    let listed = repo.git(&["worktree", "list"]);
    assert!(listed.contains("/away") && !listed.contains("merges"));
}

#[test]
fn a_landing_branch_starts_at_the_base_and_follows_it() {
    let repo = Repo::new(&[("a.txt", "1\n")]);
    let root = repo.root();
    let first = start_branch(&root, "job/landing", MAIN).unwrap();
    assert_eq!(
        (first.branch.as_str(), first.commit.clone()),
        ("job/landing", repo.tip(MAIN))
    );
    let (_, tip) = job_with(&repo, "x", "job/landing", &[("b.txt", "2\n")]);
    assert!(matches!(
        land_tip(&repo, "job/landing", &tip),
        Moved::Done { .. }
    ));
    write(&root, &[("a.txt", "3\n")]);
    commit_all(&root, "owner");
    assert_eq!(
        start_branch(&root, "job/landing", MAIN).unwrap().branch,
        "job/landing-2"
    );
    write(&root, &[("dirty.txt", "mine\n")]);
    let onto = repo.tip(MAIN);
    let place = root.parent().unwrap().join("merges/p");
    // Left over from a merge that was cut off.
    repo.git(&[
        "worktree",
        "add",
        "-q",
        "--detach",
        place.to_str().unwrap(),
        &tip,
    ]);
    write(&place, &[("half", "done")]);
    let Updated::Done { commit, .. } = refresh_branch(&root, &place, "job/landing", MAIN).unwrap()
    else {
        panic!("not merged");
    };
    assert_eq!(repo.tip("job/landing"), commit);
    assert!(
        is_ancestor(&root, &onto, &commit).unwrap() && is_ancestor(&root, &tip, &commit).unwrap()
    );
    assert_eq!(
        (repo.tip(MAIN), status(&root).as_str()),
        (onto, "?? dirty.txt")
    );
    assert!(!place.exists() && !repo.git(&["worktree", "list"]).contains("merges"));
    assert_eq!(repo.git(&["show", "job/landing:b.txt"]), "2");
}

#[test]
fn a_merge_is_undone_only_where_it_was_left_and_only_before_a_push() {
    let repo = Repo::new(&[("a.txt", "1\n")]);
    let root = repo.root();
    let (dir, tip) = job_with(&repo, "x", MAIN, &[("b.txt", "2\n")]);
    let from = repo.tip(MAIN);
    let keep = [("job/x".to_string(), tip.clone())];
    land_tip(&repo, MAIN, &tip);
    repo.git(&["worktree", "remove", "--force", dir.to_str().unwrap()]);
    assert!(delete_branch(&root, "job/x", &tip).unwrap());
    write(&root, &[("mine.txt", "mine\n")]);
    assert!(matches!(
        undo(&root, MAIN, &from, &tip, &keep).unwrap(),
        Undone::Blocked { .. }
    ));
    std::fs::remove_file(root.join("mine.txt")).unwrap();
    assert_eq!(undo(&root, MAIN, &from, &tip, &keep).unwrap(), Undone::Done);
    assert_eq!(
        (repo.tip(MAIN), repo.tip("job/x")),
        (from.clone(), tip.clone())
    );
    assert_eq!((status(&root).as_str(), read(&root, "b.txt")), ("", None));
    assert_eq!(undo(&root, MAIN, &from, &tip, &keep).unwrap(), Undone::Done);

    land_tip(&repo, MAIN, &tip);
    repo.git(&["update-ref", "refs/remotes/origin/main", &from]);
    assert_eq!(pushed_to(&root, MAIN, &from, &tip).unwrap(), None);
    repo.git(&["update-ref", "refs/remotes/fork/release", &tip]);
    let elsewhere = Some("fork/release".to_string());
    assert_eq!(pushed_to(&root, MAIN, &from, &tip).unwrap(), elsewhere);
    repo.git(&["update-ref", "refs/remotes/origin/main", &tip]);
    let undone = undo(&root, MAIN, &from, &tip, &keep).unwrap();
    assert_eq!(
        undone,
        Undone::Pushed {
            remote: "origin/main".into()
        }
    );
    assert_eq!(repo.tip(MAIN), tip);
    repo.git(&["update-ref", "-d", "refs/remotes/origin/main"]);
    repo.git(&["update-ref", "-d", "refs/remotes/fork/release"]);
    write(&root, &[("a.txt", "3\n")]);
    commit_all(&root, "owner");
    assert_eq!(
        undo(&root, MAIN, &from, &tip, &keep).unwrap(),
        Undone::Elsewhere
    );
}

#[test]
fn a_branch_goes_only_where_it_was_shown_and_not_while_it_is_open() {
    let repo = Repo::new(&[("a.txt", "1\n")]);
    let root = repo.root();
    let (dir, tip) = job_with(&repo, "x", MAIN, &[("b.txt", "2\n")]);
    assert!(delete_branch(&root, "job/x", &tip).is_err());
    repo.git(&["worktree", "remove", "--force", dir.to_str().unwrap()]);
    assert!(!delete_branch(&root, "job/x", &repo.tip(MAIN)).unwrap());
    assert_eq!(repo.tip("job/x"), tip);
    assert!(delete_branch(&root, "job/x", &tip).unwrap());
    assert!(!delete_branch(&root, "job/x", &tip).unwrap());
}

#[test]
fn commits_are_listed_newest_first() {
    let repo = Repo::new(&[("a.txt", "1\n")]);
    let (dir, _) = job_with(&repo, "x", MAIN, &[("b.txt", "2\n")]);
    write(&dir, &[("b.txt", "3\n")]);
    commit_all(&dir, "second | with a bar");
    let found = commits(&repo.root(), MAIN, "job/x").unwrap();
    let said: Vec<_> = found.iter().map(|commit| commit.summary.as_str()).collect();
    assert_eq!(said, ["second | with a bar", "x"]);
    assert_eq!(found[0].author, "Owner");
    assert!(commits(&repo.root(), "--output=x", "job/x").is_err());
}

// Small and repeatable. A failure names its seed.
struct Dice(u64);

impl Dice {
    fn roll(&mut self, sides: u64) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0 % sides
    }
}

// The owner edits, commits and switches branches while jobs land, are updated, cut off and undone, in any order.
#[test]
fn no_order_of_landings_loses_a_commit_or_an_edit() {
    for seed in 1..=3u64 {
        let mut dice = Dice(seed.wrapping_mul(0x9e37_79b9_7f4a_7c15));
        let repo = Repo::new(&[("a.txt", "1\n"), ("b.txt", "1\n")]);
        let root = repo.root();
        let mut jobs: Vec<(PathBuf, String)> = Vec::new();
        let mut kept: Vec<String> = vec![repo.tip(MAIN)];
        let mut last: Option<(String, String)> = None;
        let mut mine: Option<String> = None;
        for step in 0..22 {
            match dice.roll(9) {
                0 | 1 => {
                    let name = format!("n{step}");
                    let file = ["a.txt", "b.txt", "c.txt", "d/e.txt"][dice.roll(4) as usize];
                    let text = format!("{name}\n");
                    let (dir, tip) = job_with(&repo, &name, MAIN, &[(file, &text)]);
                    kept.push(tip);
                    jobs.push((dir, format!("job/{name}")));
                }
                2 if mine.is_none() => {
                    let text = format!("mine {step}\n");
                    write(&root, &[("mine.txt", &text)]);
                    mine = Some(text);
                }
                3 if mine.is_some() => {
                    commit_all(&root, "owner");
                    kept.push(repo.git(&["rev-parse", "HEAD"]));
                    mine = None;
                }
                4 => {
                    let on = current_branch(&root).unwrap();
                    let to = if on.as_deref() == Some(MAIN) {
                        "--detach"
                    } else {
                        MAIN
                    };
                    // Git itself refuses this when it would write over the owner's file.
                    let _ = run(&root, &["checkout", "-q", to]);
                }
                5 => {
                    if let Some((from, to)) = &last {
                        let undone = undo(&root, MAIN, from, to, &[]).unwrap();
                        if undone == Undone::Done {
                            last = None;
                        }
                    }
                }
                _ if !jobs.is_empty() => {
                    let (dir, branch) = &jobs[dice.roll(jobs.len() as u64) as usize];
                    let onto = repo.tip(MAIN);
                    let Committed::Done { .. } = commit(dir, branch, "left").unwrap() else {
                        panic!("seed {seed}: not committed");
                    };
                    if let Updated::Done { commit, tree } =
                        update(dir, branch, MAIN, &onto).unwrap()
                    {
                        kept.push(commit.clone());
                        let is_free = place_of(&root, MAIN).unwrap();
                        if dice.roll(3) == 0
                            && is_free.checkout.is_some()
                            && is_free.obstacle.is_none()
                        {
                            begin(&root, &onto, &commit);
                            run(&root, &["read-tree", "-m", "-u", &onto, &commit]).unwrap();
                            if dice.roll(2) == 0 {
                                run(&root, &["read-tree", &onto]).unwrap();
                            }
                            recover(&root, MAIN, &onto, &commit).unwrap();
                        }
                        let moved = land(&root, MAIN, &onto, &commit, Some(&tree), "test").unwrap();
                        if matches!(moved, Moved::Done { .. } | Moved::Already { .. })
                            && commit != onto
                        {
                            last = Some((onto, commit));
                        }
                    }
                }
                _ => {}
            }
            if let Some(text) = &mine {
                assert_eq!(
                    read(&root, "mine.txt").as_ref(),
                    Some(text),
                    "seed {seed}, step {step}"
                );
            } else {
                assert_eq!(status(&root), "", "seed {seed}, step {step}");
            }
            let everywhere = repo.git(&["rev-list", "--all"]);
            for commit in &kept {
                assert!(
                    everywhere.contains(commit),
                    "seed {seed}, step {step}: {commit} is lost"
                );
            }
        }
    }
}

// A remote whose main has a teammate's commit on top of what this repository's main has now.
fn with_remote(repo: &Repo) -> tempfile::TempDir {
    let remote = tempfile::tempdir().unwrap();
    run(remote.path(), &["init", "-q", "--bare"]).unwrap();
    repo.git(&["remote", "add", "origin", &text(remote.path())]);
    repo.git(&["push", "-q", "-u", "origin", MAIN]);
    let (_, theirs) = job_with(repo, "theirs", MAIN, &[("theirs.txt", "t\n")]);
    repo.git(&["push", "-q", "origin", &format!("{theirs}:refs/heads/main")]);
    remote
}

fn start_from(repo: &Repo) -> String {
    crate::git::worktrees::start_point(&repo.root(), MAIN, true, false, true)
}

fn others_of(repo: &Repo, start: &str) -> LandLook {
    look(&repo.root(), None, "job/x", MAIN, Some(start), None).unwrap()
}

#[test]
fn what_the_remote_had_first_is_not_the_jobs_and_stays_when_it_is_undone() {
    let repo = Repo::new(&[("a.txt", "1\n")]);
    let root = repo.root();
    let _remote = with_remote(&repo);
    let from = repo.tip(MAIN);
    let (dir, commit) = job_with(&repo, "x", &start_from(&repo), &[("x.txt", "x\n")]);
    let theirs = repo.git(&["rev-parse", "origin/main"]);
    assert_eq!(start(&dir, Some(MAIN), None).unwrap(), Some(theirs.clone()));
    let seen = others_of(&repo, &theirs);
    assert_eq!(
        (seen.ahead, seen.foreign, seen.is_start_current),
        (2, 0, false)
    );
    let others = seen.others.unwrap();
    assert_eq!(
        (others.name.as_str(), others.count, &others.tip),
        ("origin/main", 1, &theirs)
    );
    assert!(others.can_forward && !others.is_on_base);

    land(&root, MAIN, &from, &others.tip, None, "test").unwrap();
    assert_eq!(read(&root, "theirs.txt").as_deref(), Some("t\n"));
    let seen = others_of(&repo, &theirs);
    assert!(seen.others.is_none() && seen.is_start_current);
    land(&root, MAIN, &theirs, &commit, None, "test").unwrap();
    let undone = undo(&root, MAIN, &theirs, &commit, &[]).unwrap();
    assert_eq!(undone, Undone::Done);
    assert_eq!((repo.tip(MAIN), status(&root)), (theirs, String::new()));
}

#[test]
fn a_main_with_commits_of_its_own_is_not_moved_to_the_remotes() {
    let repo = Repo::new(&[("a.txt", "1\n")]);
    let root = repo.root();
    let _remote = with_remote(&repo);
    write(&root, &[("mine.txt", "m\n")]);
    commit_all(&root, "mine");
    let mine = repo.tip(MAIN);
    assert_eq!(start_from(&repo), MAIN);
    let (dir, _) = job_with(&repo, "x", MAIN, &[("x.txt", "x\n")]);
    assert_eq!(start(&dir, Some(MAIN), None).unwrap(), Some(mine.clone()));
    assert!(others_of(&repo, &mine).others.is_none());

    run(&dir, &["merge", "-q", "--no-edit", "origin/main"]).unwrap();
    let others = others_of(&repo, &mine).others.unwrap();
    assert_eq!((others.count, others.can_forward), (1, false));
    run(&root, &["merge", "-q", "--no-edit", "origin/main"]).unwrap();
    assert!(others_of(&repo, &mine).others.is_none());
}

#[test]
fn without_a_remote_that_answers_a_job_starts_from_the_local_main() {
    let repo = Repo::new(&[("a.txt", "1\n")]);
    let main = repo.tip(MAIN);
    let begin = |name: &str| {
        assert_eq!(start_from(&repo), MAIN);
        let (dir, _) = job_with(&repo, name, MAIN, &[("x.txt", "x\n")]);
        assert_eq!(start(&dir, Some(MAIN), None).unwrap(), Some(main.clone()));
    };
    begin("x");
    assert!(others_of(&repo, &main).others.is_none());
    let remote = with_remote(&repo);
    drop(remote);
    begin("y");
}

#[test]
fn a_landing_branch_takes_the_commits_of_its_base_first() {
    let repo = Repo::new(&[("a.txt", "1\n")]);
    let root = repo.root();
    start_branch(&root, "landing", MAIN).unwrap();
    write(&root, &[("mine.txt", "m\n")]);
    commit_all(&root, "mine");
    let (_, tip) = job_with(&repo, "x", MAIN, &[("x.txt", "x\n")]);
    let seen = || look(&root, None, "job/x", "landing", None, Some(MAIN)).unwrap();
    let others = seen().others.unwrap();
    assert_eq!((others.name.as_str(), others.count), (MAIN, 1));
    assert!(others.is_on_base);
    let away = tempfile::tempdir().unwrap();
    refresh_branch(&root, &away.path().join("merge"), "landing", MAIN).unwrap();
    assert!(seen().others.is_none());
    land_tip(&repo, "landing", &tip);
}
