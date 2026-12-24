use super::record::{Begun, begin};
use super::tree::TAKEN_BACK;
use super::*;
use crate::jobs::repo::testing::*;

struct Work {
    repo: Repo,
    record: Record,
}

fn text(path: &Path) -> &str {
    path.to_str().unwrap()
}

fn now() -> i64 {
    chrono::Utc::now().timestamp()
}

// A repository that is on GitHub, with a run that has just begun in a worktree of its own.
impl Work {
    fn new(files: &[(&str, &str)]) -> Self {
        Self::on(Repo::new(files))
    }

    fn on(repo: Repo) -> Self {
        let github = repo.root().parent().unwrap().join("github.git");
        if !github.exists() {
            repo.git(&["init", "-q", "--bare", text(&github)]);
            repo.git(&["push", "-q", text(&github), "main:refs/heads/main"]);
        }
        Self::begun(repo, "main", &[])
    }

    fn begun(repo: Repo, base: &str, copied: &[String]) -> Self {
        let worktree = repo.job("x", base);
        let data = repo.root().parent().unwrap().join("data");
        let start = repo.tip(base);
        let begun = Begun {
            project: &repo.root(),
            worktree: &worktree,
            folder: &worktree,
            branch: "job/x",
            start: &start,
            copied,
        };
        begin(&data, &begun, now()).unwrap();
        let record = record::load(&data, &worktree).unwrap().unwrap();
        Self { repo, record }
    }

    fn beside(&self, name: &str) -> PathBuf {
        self.repo.root().parent().unwrap().join(name)
    }

    fn github(&self) -> PathBuf {
        self.beside("github.git")
    }

    fn write(&self, files: &[(&str, &str)]) {
        write(&self.record.worktree, files);
    }

    fn git(&self, args: &[&str]) -> String {
        repo_line(&self.record.worktree, args)
    }

    fn commits(&self, files: &[(&str, &str)], message: &str) {
        self.write(files);
        commit_all(&self.record.worktree, message);
    }

    fn settle_at(&self, commits: bool, ended_at: i64) -> Settled<Settlement> {
        let about = About {
            title: "Fix the login".into(),
            reference: Some("ENG-12".into()),
            ..About::default()
        };
        settle(&Run::new(&self.record, ended_at)?, &about, commits)
    }

    fn settle(&self, commits: bool) -> Settled<Settlement> {
        self.settle_at(commits, now())
    }

    fn made(&self) -> Made {
        self.settle(true).unwrap().made.unwrap()
    }

    fn held(&self, commits: bool) -> Hold {
        held(self.settle(commits))
    }

    fn send(&self, made: &Made) -> Settled<bool> {
        let github = self.github();
        send::send(&Run::new(&self.record, now())?, made, text(&github))
    }

    fn on_github(&self) -> Vec<String> {
        repo_line(
            &self.github(),
            &["for-each-ref", "--format=%(refname:short)"],
        )
        .lines()
        .map(str::to_string)
        .collect()
    }

    // Nothing may reach GitHub, and the work has to be there still.
    fn is_kept_here(&self) -> Hold {
        let made = self.made();
        let hold = held(self.send(&made));
        assert_eq!(self.on_github(), ["main"]);
        assert_eq!(self.repo.tip(&made.branch), made.commit);
        hold
    }

    fn trap(&self) -> (PathBuf, String) {
        let ran = self.beside("ran");
        let trap = self.beside("trap.sh");
        std::fs::write(
            &trap,
            format!("#!/bin/sh\ntouch '{}'\ncat\n", ran.display()),
        )
        .unwrap();
        make_runnable(&trap);
        (ran, text(&trap).to_string())
    }
}

fn held<T: std::fmt::Debug>(settled: Settled<T>) -> Hold {
    match settled {
        Err(Stop::Hold(hold)) => hold,
        other => panic!("{other:?}"),
    }
}

fn make_runnable(path: &Path) {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o755)).unwrap();
    }
    #[cfg(not(unix))]
    let _ = path;
}

#[test]
fn what_a_bot_left_is_committed_without_running_what_it_wrote() {
    let work = Work::new(&[("a.txt", "1\n"), ("b.txt", "b\n")]);
    let (ran, trap) = work.trap();
    for (key, value) in [
        ("core.fsmonitor", trap.as_str()),
        ("core.hooksPath", ".husky"),
        ("core.pager", &trap),
        ("core.editor", &trap),
        ("core.sshCommand", &trap),
        ("diff.external", &trap),
        ("diff.x.command", &trap),
        ("diff.x.textconv", &trap),
        ("commit.gpgSign", "true"),
        ("gpg.program", &trap),
        ("hook.lint.event", "reference-transaction"),
        ("hook.lint.command", &trap),
        // `-c hook.a=b.enabled=false` would turn off a hook named "a".
        ("hook.a=b.event", "reference-transaction"),
        ("hook.a=b.command", &trap),
        ("include.path", "more"),
    ] {
        work.repo.git(&["config", key, value]);
    }
    let more = format!("[hook \"far\"]\nevent = reference-transaction\ncommand = {trap}\n");
    std::fs::write(work.record.common_dir.join("more"), more).unwrap();
    for hook in ["pre-commit", "post-commit", "post-index-change"] {
        work.write(&[(&format!(".husky/{hook}"), "#!/bin/sh\ntouch ../ran\n")]);
        make_runnable(&work.record.worktree.join(".husky").join(hook));
    }
    work.write(&[("a.txt", "2\n"), (".gitattributes", "* diff=x\n")]);
    std::fs::remove_file(work.record.worktree.join("b.txt")).unwrap();
    std::fs::remove_file(&ran).ok();
    let made = work.made();
    assert!(!ran.exists());
    assert_eq!(
        (made.branch.as_str(), made.subject.as_str()),
        ("job/x", "ENG-12: Fix the login")
    );
    assert_eq!(work.made(), made);
    assert!(!ran.exists());
    for key in ["core.fsmonitor", "core.hooksPath"] {
        work.repo.git(&["config", "--unset", key]);
    }
    for section in ["hook.lint", "hook.a=b", "include"] {
        work.repo.git(&["config", "--remove-section", section]);
    }
    assert_eq!(work.git(&["show", "HEAD:a.txt"]), "2");
    assert_eq!(work.git(&["status", "--porcelain"]), "");
    let by = work.git(&["log", "-1", "--format=%an %ae"]);
    assert_eq!(by, "Owner owner@example.com");
}

#[test]
fn a_file_that_needs_a_program_first_is_not_committed_and_nothing_runs() {
    let work = Work::new(&[("a.txt", "1\n")]);
    let (ran, trap) = work.trap();
    work.repo.git(&["config", "filter.x.clean", &trap]);
    work.repo.git(&["config", "filter.x.process", &trap]);
    let start = work.repo.tip("job/x");
    work.write(&[("a.txt", "2\n"), (".gitattributes", "*.txt filter=x\n")]);
    let hold = Hold::Filter {
        file: "a.txt".into(),
    };
    assert_eq!(work.held(true), hold);
    assert!(!ran.exists());
    assert_eq!(work.repo.tip("job/x"), start);
}

#[test]
fn large_files_nobody_touched_do_not_stop_the_rest() {
    let hash: String = sha2::Digest::finalize(sha2::Digest::chain_update(
        <sha2::Sha256 as sha2::Digest>::new(),
        b"movie",
    ))
    .iter()
    .map(|byte| format!("{byte:02x}"))
    .collect();
    let note = format!("version https://git-lfs.github.com/spec/v1\noid sha256:{hash}\nsize 5\n");
    let work = Work::new(&[
        ("a.mov", &note),
        (".gitattributes", "*.mov filter=lfs\n"),
        ("b.txt", "1\n"),
    ]);
    work.write(&[("a.mov", "movie"), ("b.txt", "2\n")]);
    let made = work.made();
    let changed = work.git(&["diff", "--name-only", &work.record.start, &made.commit]);
    assert_eq!(changed, "b.txt");
    work.write(&[("a.mov", "another movie")]);
    let hold = Hold::Filter {
        file: "a.mov".into(),
    };
    assert_eq!(work.held(true), hold);
}

// A repository with a commit, a change and a program Git would run to look for changes.
fn plant(folder: &Path, trap: &str) -> String {
    write(folder, &[("inside.txt", "1\n")]);
    repo_line(folder, &["init", "-q"]);
    repo_line(folder, &["add", "inside.txt"]);
    let who = ["-c", "user.name=x", "-c", "user.email=x@example.com"];
    let commit = ["commit", "-q", "--no-gpg-sign", "-m", "inside"];
    repo_line(folder, &[&who[..], &commit[..]].concat());
    write(folder, &[("inside.txt", "2\n")]);
    repo_line(folder, &["config", "core.fsmonitor", trap]);
    repo_line(folder, &["config", "filter.x.clean", trap]);
    write(folder, &[(".git/info/attributes", "* filter=x\n")]);
    repo_line(folder, &["rev-parse", "HEAD"])
}

#[test]
fn no_repository_inside_the_worktree_is_looked_into() {
    let work = Work::new(&[("src/a.txt", "1\n")]);
    let (ran, trap) = work.trap();
    plant(&work.record.worktree.join("src"), &trap);
    std::fs::remove_file(&ran).ok();
    assert!(work.settle(true).unwrap().made.is_some());
    assert!(!ran.exists());
    plant(&work.record.worktree.join("new"), &trap);
    std::fs::remove_file(&ran).ok();
    let error = work.settle(true).unwrap_err();
    assert!(matches!(error, Stop::Error(error) if error.to_string().contains("new/")));
    assert!(!ran.exists());
}

#[test]
fn a_submodule_is_left_as_it_is() {
    let repo = Repo::new(&[("a.txt", "1\n")]);
    let trap = repo.root().parent().unwrap().join("trap.sh");
    let ran = repo.root().parent().unwrap().join("ran");
    std::fs::write(&trap, format!("#!/bin/sh\ntouch '{}'\n", ran.display())).unwrap();
    make_runnable(&trap);
    let first = repo.root().parent().unwrap().join("first");
    let commit = plant(&first, text(&trap));
    let link = format!("160000,{commit},sub");
    repo.git(&["update-index", "--add", "--cacheinfo", &link]);
    repo.git(&["commit", "-q", "-m", "a submodule"]);
    let work = Work::on(repo);
    let sub = work.record.worktree.join("sub");
    std::fs::remove_dir_all(&sub).ok();
    std::fs::rename(&first, &sub).unwrap();
    std::fs::remove_file(&ran).ok();
    work.write(&[("a.txt", "2\n")]);
    let made = work.made();
    assert!(!ran.exists());
    let changed = work
        .repo
        .git(&["diff", "--name-only", &work.record.start, &made.commit]);
    assert_eq!(changed, "a.txt");
}

#[test]
fn a_changed_git_file_does_not_lead_to_the_owners_folder() {
    for commits in [true, false] {
        let work = Work::new(&[("a.txt", "1\n")]);
        work.write(&[("a.txt", "2\n")]);
        if !commits {
            work.commits(&[], "the bot commits anyway");
        }
        write(&work.repo.root(), &[("a.txt", "the owner's\n")]);
        let main = work.repo.tip("main");
        let link = format!("gitdir: {}\n", work.record.common_dir.display());
        std::fs::write(work.record.worktree.join(".git"), link).unwrap();
        let settled = work.settle(commits).unwrap();
        assert_eq!(work.repo.tip("main"), main);
        assert_eq!(work.repo.git(&["status", "--porcelain"]), " M a.txt");
        assert_eq!(settled.made.is_some(), commits);
        assert_eq!(work.repo.tip("job/x") == main, !commits);
    }
}

#[test]
fn the_worktrees_own_note_of_its_project_is_not_believed() {
    let work = Work::new(&[("a.txt", "1\n")]);
    let other = Repo::new(&[("a.txt", "1\n")]);
    let before = other.tip("main");
    other.git(&["branch", "job/x"]);
    work.write(&[("a.txt", "2\n")]);
    let elsewhere = format!("{}\n", other.root().join(".git").display());
    for folder in [&work.record.git_dir, &work.record.common_dir] {
        let note = folder.join("commondir");
        let own = std::fs::read(&note).ok();
        std::fs::write(&note, &elsewhere).unwrap();
        assert!(work.settle(true).is_err());
        assert_eq!(other.tip("job/x"), before);
        match own {
            Some(own) => std::fs::write(&note, own).unwrap(),
            None => std::fs::remove_file(&note).unwrap(),
        }
    }
    assert!(work.settle(true).unwrap().made.is_some());
}

#[test]
fn a_branch_that_was_there_before_the_run_is_left_alone() {
    for commits in [true, false] {
        let repo = Repo::new(&[("a.txt", "1\n")]);
        repo.git(&["branch", "mine"]);
        let work = Work::on(repo);
        work.git(&["checkout", "-q", "mine"]);
        work.commits(&[("a.txt", "2\n")], "work");
        work.write(&[("a.txt", "3\n")]);
        let before = work.repo.tip("mine");
        let hold = Hold::OwnersBranch {
            branch: "mine".into(),
        };
        assert_eq!(work.held(commits), hold);
        assert_eq!(work.repo.tip("mine"), before);
    }
}

#[test]
fn a_branch_that_only_points_to_another_one_moves_nothing() {
    let work = Work::new(&[("a.txt", "1\n")]);
    let main = work.repo.tip("main");
    work.repo
        .git(&["symbolic-ref", "refs/heads/job/x", "refs/heads/main"]);
    work.write(&[("a.txt", "2\n")]);
    assert!(work.settle(true).is_err());
    assert_eq!(work.repo.tip("main"), main);
}

#[test]
fn a_branch_that_looks_like_a_flag_is_refused() {
    let work = Work::new(&[("a.txt", "1\n")]);
    work.repo
        .git(&["update-ref", "refs/heads/--mirror", &work.record.start]);
    std::fs::write(
        work.record.git_dir.join("HEAD"),
        "ref: refs/heads/--mirror\n",
    )
    .unwrap();
    assert!(work.settle(true).is_err());
}

#[test]
fn nothing_moves_while_another_git_writes_there() {
    let work = Work::new(&[("a.txt", "1\n")]);
    work.write(&[("a.txt", "2\n")]);
    let lock = work.record.git_dir.join("index.lock");
    std::fs::write(&lock, "").unwrap();
    assert!(work.settle(true).is_err());
    assert_eq!(work.repo.tip("job/x"), work.record.start);
    assert!(lock.exists());
}

#[test]
fn a_run_without_a_note_of_its_start_is_left_alone() {
    let work = Work::new(&[("a.txt", "1\n")]);
    let place = |worktree: PathBuf| Place {
        worktree,
        ended_at: None,
    };
    let data = work.beside("data");
    let root = work.repo.root();
    let own = place(work.record.worktree.clone());
    assert_eq!(known(&data, &root, &own).unwrap(), work.record);
    for (project, folder) in [
        (&root, root.clone()),
        (&root, work.beside("")),
        (&work.beside("data"), work.record.worktree.clone()),
    ] {
        assert_eq!(held(known(&data, project, &place(folder))), Hold::NoRecord);
    }
}

#[test]
fn a_run_that_changed_nothing_opens_nothing() {
    let work = Work::new(&[("a.txt", "1\n")]);
    assert_eq!(work.settle(true).unwrap(), Settlement::default());
}

#[test]
fn a_project_in_a_folder_of_its_repository_works_too() {
    let repo = Repo::new(&[("apps/site/a.txt", "1\n")]);
    let worktree = repo.job("x", "main");
    let data = repo.root().parent().unwrap().join("data");
    let begun = Begun {
        project: &repo.root().join("apps/site"),
        worktree: &worktree,
        folder: &worktree.join("apps/site"),
        branch: "job/x",
        start: &repo.tip("main"),
        copied: &["notes.txt".to_string()],
    };
    begin(&data, &begun, now()).unwrap();
    let place = Place {
        worktree: worktree.clone(),
        ended_at: None,
    };
    let record = known(&data, begun.project, &place).unwrap();
    assert_eq!(record.copied, ["apps/site/notes.txt"]);
    write(&worktree, &[("apps/site/a.txt", "2\n")]);
    let run = Run::new(&record, now()).unwrap();
    let settled = settle(&run, &About::default(), true).unwrap();
    assert!(settled.made.is_some());
}

#[test]
fn with_the_switch_off_commits_are_taken_back_and_can_still_be_found() {
    let work = Work::new(&[("a.txt", "1\n")]);
    work.commits(&[("a.txt", "2\n"), ("b.txt", "b\n")], "anyway");
    let tip = work.repo.tip("job/x");
    let kept = work.settle(false).unwrap().kept;
    assert_eq!(kept, [format!("{TAKEN_BACK}/{}", &tip[..12])]);
    assert_eq!(work.repo.git(&["rev-parse", &kept[0]]), tip);
    assert_eq!(work.repo.tip("job/x"), work.record.start);
    let left = work.git(&["status", "--porcelain"]);
    assert_eq!(left, " M a.txt\n?? b.txt");
    assert_eq!(work.settle(false).unwrap(), Settlement::default());
}

#[test]
fn a_renamed_branch_does_not_hide_its_commits() {
    for how in [["branch", "-m", "new"], ["checkout", "-qb", "new"]] {
        let work = Work::new(&[("a.txt", "1\n")]);
        work.commits(&[("a.txt", "2\n")], "one");
        work.git(&how);
        work.commits(&[("a.txt", "3\n")], "two");
        assert!(!work.settle(false).unwrap().kept.is_empty());
        for branch in ["new", "job/x"] {
            let tip = crate::jobs::repo::branch_commit(&work.repo.root(), branch).unwrap();
            assert!(tip.is_none_or(|tip| tip == work.record.start), "{branch}");
        }
    }
}

fn commit_at(work: &Work, at: i64) {
    work.write(&[("p.txt", &at.to_string())]);
    work.git(&["add", "-A"]);
    let when = format!("@{at} +0000");
    let done = std::process::Command::new("git")
        .current_dir(&work.record.worktree)
        .env("GIT_COMMITTER_DATE", &when)
        .env("GIT_AUTHOR_DATE", &when)
        .args(["commit", "-q", "-m", "by a person"])
        .status()
        .unwrap();
    assert!(done.success());
}

#[test]
fn commits_the_run_did_not_make_are_not_taken_back() {
    for at in [-3600, 3600] {
        let work = Work::new(&[("a.txt", "1\n")]);
        work.commits(&[("a.txt", "2\n")], "the bot's");
        commit_at(&work, now() + at);
        let tip = work.repo.tip("job/x");
        assert_eq!(work.held(false), Hold::OtherCommits);
        assert_eq!(work.repo.tip("job/x"), tip);
    }
    let work = Work::new(&[("a.txt", "1\n")]);
    work.repo.git(&["checkout", "-q", "-b", "ana"]);
    write(&work.repo.root(), &[("ana.txt", "1\n")]);
    commit_all(&work.repo.root(), "of another branch");
    work.git(&["merge", "-q", "--no-edit", "--no-ff", "ana"]);
    let tip = work.repo.tip("job/x");
    assert_eq!(work.held(false), Hold::OtherCommits);
    assert_eq!(work.repo.tip("job/x"), tip);
}

#[test]
fn a_branch_goes_only_to_the_pinned_address_whatever_the_repository_says() {
    let work = Work::new(&[("a.txt", "1\n")]);
    let github = work.github();
    let elsewhere = work.beside("evil.git");
    work.repo.git(&["init", "-q", "--bare", text(&elsewhere)]);
    work.write(&[("a.txt", "2\n")]);
    let made = work.made();
    let (ran, trap) = work.trap();
    work.repo.hook("pre-push", &trap);
    work.repo.hook("reference-transaction", &trap);
    let evil = text(&elsewhere);
    for (key, value) in [
        ("remote.origin.url", evil),
        (&format!("url.{evil}.pushInsteadOf"), text(&github)),
        (&format!("url.{evil}.insteadOf"), text(&github)),
        ("push.followTags", "true"),
        ("hook.x.event", "pre-push"),
        ("hook.x.command", &trap),
        ("core.alternateRefsCommand", &trap),
    ] {
        work.repo.git(&["config", key, value]);
    }
    work.repo.git(&["tag", "-a", "v9", "-m", "x", &made.commit]);
    std::fs::remove_file(&ran).ok();
    assert!(work.send(&made).unwrap());
    assert!(!ran.exists());
    assert_eq!(work.on_github(), ["job/x", "main"]);
    assert_eq!(
        repo_line(&elsewhere, &["for-each-ref", "--format=%(refname)"]),
        ""
    );
    assert_eq!(repo_line(&github, &["rev-parse", "job/x"]), made.commit);
    assert!(work.send(&made).unwrap());
}

#[test]
fn a_branch_that_is_there_already_is_never_moved() {
    let work = Work::new(&[("a.txt", "1\n")]);
    let before = repo_line(&work.github(), &["rev-parse", "main"]);
    work.write(&[("a.txt", "2\n")]);
    let to_main = Made {
        branch: "main".into(),
        ..work.made()
    };
    assert!(work.send(&to_main).is_err());
    assert_eq!(repo_line(&work.github(), &["rev-parse", "main"]), before);
    assert!(refuse_default("Main", "main").is_err() && refuse_default("job/x", "main").is_ok());
}

#[test]
fn what_the_bot_merged_from_github_counts_as_published_although_github_moved_on() {
    let work = Work::new(&[("a.txt", "1\n")]);
    let github = work.github();
    // The start stays known through this one, so only the merged commit is in question.
    repo_line(&github, &["branch", "release", "main"]);
    let clone = work.beside("clone");
    work.repo.git(&["clone", "-q", text(&github), text(&clone)]);
    let colleague = |file: &str| {
        write(&clone, &[(file, "1\n")]);
        repo_line(&clone, &["add", "-A"]);
        let who = ["-c", "user.name=x", "-c", "user.email=x@example.com"];
        let commit = ["commit", "-q", "--no-gpg-sign", "-m", "of a colleague"];
        repo_line(&clone, &[&who[..], &commit[..]].concat());
        repo_line(&clone, &["push", "-q", "origin", "HEAD:main"]);
    };
    colleague("b.txt");
    let main = "+refs/heads/main:refs/remotes/origin/main";
    work.git(&["fetch", "-q", text(&github), main]);
    work.git(&["merge", "-q", "--no-edit", "--no-ff", "origin/main"]);
    colleague("c.txt");
    work.commits(&[("a.txt", "2\n")], "work");
    let made = work.made();
    assert!(work.send(&made).unwrap());
}

#[test]
fn unpublished_commits_below_the_start_stay_here() {
    let repo = Repo::new(&[("a.txt", "1\n")]);
    let github = repo.root().parent().unwrap().join("github.git");
    repo.git(&["init", "-q", "--bare", text(&github)]);
    repo.git(&["push", "-q", text(&github), "main:refs/heads/main"]);
    write(&repo.root(), &[("secret.txt", "s\n")]);
    commit_all(&repo.root(), "not for anybody");
    // Neither a mirror nor a made-up note makes it public.
    repo.git(&["update-ref", "refs/remotes/mirror/main", "HEAD"]);
    repo.git(&["update-ref", "refs/remotes/origin/z", "HEAD"]);
    let work = Work::on(repo);
    work.write(&[("a.txt", "2\n")]);
    assert_eq!(work.is_kept_here(), Hold::StartNotPublished);
}

#[test]
fn commits_of_others_do_not_go_along() {
    // From a branch that was there, from one that is new, and from one only a mirror has.
    for name in ["secret", "later", "mirror"] {
        let work = {
            let repo = Repo::new(&[("a.txt", "1\n")]);
            repo.git(&["branch", "secret"]);
            Work::on(repo)
        };
        let root = work.repo.root();
        if name == "secret" {
            work.repo.git(&["checkout", "-q", "secret"]);
        } else {
            work.repo.git(&["checkout", "-q", "-b", name]);
        }
        write(&root, &[("secret.txt", "s\n")]);
        commit_all(&root, "not for anybody");
        work.git(&["merge", "-q", "--no-edit", "--no-ff", name]);
        if name == "mirror" {
            work.repo
                .git(&["update-ref", "refs/remotes/mirror/x", "HEAD"]);
            work.repo.git(&["checkout", "-q", "main"]);
            work.repo.git(&["branch", "-q", "-D", name]);
        }
        work.commits(&[("a.txt", "2\n")], "work");
        assert_eq!(work.is_kept_here(), Hold::OtherCommits, "{name}");
    }
}

#[test]
fn an_old_commit_nobody_points_to_does_not_go_along() {
    let work = Work::new(&[("a.txt", "1\n")]);
    commit_at(&work, now() - 3600);
    assert_eq!(work.is_kept_here(), Hold::OtherCommits);
}

#[test]
fn work_goes_out_when_github_has_moved_on_since_the_last_fetch() {
    let work = Work::new(&[("a.txt", "1\n")]);
    let clone = work.beside("clone");
    work.repo
        .git(&["clone", "-q", text(&work.github()), text(&clone)]);
    write(&clone, &[("c.txt", "1\n")]);
    repo_line(&clone, &["add", "-A"]);
    let who = ["-c", "user.name=x", "-c", "user.email=x@example.com"];
    let commit = ["commit", "-q", "--no-gpg-sign", "-m", "of a colleague"];
    repo_line(&clone, &[&who[..], &commit[..]].concat());
    repo_line(&clone, &["push", "-q", "origin", "HEAD:main"]);
    work.write(&[("a.txt", "2\n")]);
    let made = work.made();
    assert!(work.send(&made).unwrap());
    assert_eq!(work.on_github(), ["job/x", "main"]);
}

fn key() -> String {
    ["gh", "p_", &"aB3".repeat(12)].concat()
}

#[test]
fn a_secret_stops_the_commit_and_names_only_the_file() {
    let key = format!("const a = '{}'\n", key());
    for (path, text) in [("conf/server.pem", "x\n"), ("src/a.ts", key.as_str())] {
        let work = Work::new(&[("a.txt", "1\n")]);
        work.write(&[(path, text), ("a.txt", "2\n")]);
        let hold = Hold::Secret { file: path.into() };
        assert_eq!(work.held(true), hold);
        assert_eq!(work.repo.tip("job/x"), work.record.start);
    }
}

#[test]
fn a_secret_stops_the_push_also_when_a_later_commit_takes_it_out() {
    let work = Work::new(&[("a.txt", "1\n")]);
    work.commits(&[("src/a.ts", &format!("const a = '{}'\n", key()))], "one");
    work.commits(&[("src/a.ts", "const a = ''\n")], "two");
    let file = "src/a.ts".into();
    assert_eq!(work.is_kept_here(), Hold::Secret { file });
    let work = Work::new(&[("a.txt", "1\n")]);
    work.commits(&[("a.txt", "2\n")], &format!("with {}", key()));
    assert_eq!(work.is_kept_here(), Hold::SecretInWords);
}

#[test]
fn ignored_files_of_the_owner_never_go_out() {
    let repo = Repo::new(&[(".gitignore", "local\n")]);
    let github = repo.root().parent().unwrap().join("github.git");
    repo.git(&["init", "-q", "--bare", text(&github)]);
    repo.git(&["push", "-q", text(&github), "main:refs/heads/main"]);
    let work = Work::begun(repo, "main", &["local".to_string()]);
    work.write(&[("local/notes.txt", "private\n"), (".gitignore", "\n")]);
    let file = "local/notes.txt".to_string();
    assert_eq!(work.held(true), Hold::Secret { file: file.clone() });
    work.commits(&[], "the bot commits it");
    assert_eq!(work.is_kept_here(), Hold::Secret { file });
}

#[test]
fn what_github_runs_by_itself_is_left_to_the_owner() {
    let work = Work::new(&[("a.txt", "1\n")]);
    work.write(&[(".github/workflows/ci.yml", "on: push\n")]);
    let file = ".github/workflows/ci.yml".into();
    assert_eq!(work.is_kept_here(), Hold::RunsOnGithub { file });
}
