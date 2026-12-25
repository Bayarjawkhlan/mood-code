use super::changes::{FILE_MAX_BYTES, FILES_MAX};
use super::object::Format;
use super::publish::Ready;
use super::*;
use crate::jobs::repo::testing::{commit_all, repo_line, write};

const WHO: [&str; 4] = ["-c", "user.name=x", "-c", "user.email=x@example.com"];

fn text(path: &Path) -> &str {
    path.to_str().unwrap()
}

// `main` is the owner's project, `github.git` stands for GitHub, and `x` is the worktree a run has just begun in.
struct Work {
    dir: tempfile::TempDir,
    record: Record,
}

struct Setup<'a> {
    format: Format,
    base: &'a str,
    files: &'a [(&'a str, &'a str)],
    // Runs in the project before it is on GitHub, and before the worktree is made.
    before: &'a dyn Fn(&Path),
    unpublished: &'a dyn Fn(&Path),
    copied: &'a [(&'a str, &'a str)],
    // The project's own folder in its repository.
    folder: &'a str,
}

impl Default for Setup<'_> {
    fn default() -> Self {
        Self {
            format: Format::Sha1,
            base: "main",
            files: &[("a.txt", "1\n")],
            before: &|_| {},
            unpublished: &|_| {},
            copied: &[],
            folder: "",
        }
    }
}

impl Work {
    fn new(files: &[(&str, &str)]) -> Self {
        Self::with(&Setup {
            files,
            ..Setup::default()
        })
    }

    fn with(setup: &Setup) -> Self {
        Self::within(tempfile::tempdir().unwrap(), setup)
    }

    fn within(dir: tempfile::TempDir, setup: &Setup) -> Self {
        let root = dir.path().canonicalize().unwrap();
        let (main, github) = (root.join("main"), root.join("github.git"));
        let (worktree, data) = (root.join("x"), root.join("data"));
        std::fs::create_dir(&main).unwrap();
        std::fs::create_dir(&data).unwrap();
        let format = format!("--object-format={}", setup.format.name());
        repo_line(&main, &["init", "-q", "-b", "main", &format]);
        for (key, value) in [
            ("user.name", "Owner"),
            ("user.email", "owner@example.com"),
            ("commit.gpgsign", "false"),
            ("core.excludesFile", "/dev/null"),
        ] {
            repo_line(&main, &["config", key, value]);
        }
        write(&main, setup.files);
        commit_all(&main, "start");
        (setup.before)(&main);
        repo_line(&root, &["init", "-q", "--bare", &format, text(&github)]);
        repo_line(&github, &["config", "uploadpack.allowFilter", "true"]);
        repo_line(&main, &["push", "-q", text(&github), "main"]);
        (setup.unpublished)(&main);
        let add = [
            "worktree",
            "add",
            "-q",
            "-b",
            "job/x",
            text(&worktree),
            setup.base,
        ];
        repo_line(&main, &add);
        let folder = worktree.join(setup.folder);
        write(&folder, setup.copied);
        let copied: Vec<String> = setup.copied.iter().map(|(at, _)| (*at).into()).collect();
        let begun = Begun {
            project: &main.join(setup.folder),
            worktree: &worktree,
            folder: &folder,
            branch: "job/x",
            start: &repo_line(&main, &["rev-parse", setup.base]),
            copied: &copied,
        };
        begin(&data, &begun).unwrap();
        let place = Place {
            worktree: worktree.clone(),
            ended_at: None,
        };
        let record = known(&data, begun.project, &place).unwrap();
        Self { dir, record }
    }

    fn at(&self, name: &str) -> PathBuf {
        self.dir.path().canonicalize().unwrap().join(name)
    }

    fn tree(&self) -> &Path {
        &self.record.worktree
    }

    fn write(&self, files: &[(&str, &str)]) {
        write(self.tree(), files);
    }

    fn remove(&self, path: &str) {
        std::fs::remove_file(self.tree().join(path)).unwrap();
    }

    fn prepare(&self) -> Settled<(Option<Ready>, Vec<String>)> {
        let Some(mut look) = changed(&self.record)? else {
            return Ok((None, Vec::new()));
        };
        let github = self.at("github.git");
        let wanted = Wanted {
            address: &format!("file://{}", github.display()),
            default_branch: "main",
            handle: "moss",
            about: "ENG-12: Fix the login",
            message: "fix: let people sign in",
            author: Author {
                name: "owner".into(),
                email: "1+owner@users.noreply.github.com".into(),
                at: 1_790_000_000,
            },
        };
        let ready = prepare(&self.at("data"), &self.record, &mut look, wanted)?;
        Ok((ready, look.left_out))
    }

    // Pushes, and says what is new on GitHub: "M a.txt" and so on, below the branch it is on.
    fn sent(&self) -> (String, Vec<String>, Vec<String>) {
        let (ready, left_out) = self.prepare().unwrap();
        let ready = ready.expect("there is something to push");
        push(&ready).unwrap();
        let github = self.at("github.git");
        let tip = repo_line(&github, &["rev-parse", &ready.branch]);
        assert_eq!(tip, ready.commit);
        let parents = repo_line(&github, &["log", "-1", "--format=%P", &tip]);
        assert_eq!(parents, self.record.start);
        repo_line(&github, &["fsck", "--strict", "--no-dangling"]);
        let names = [
            "diff",
            "--no-renames",
            "--name-status",
            &self.record.start,
            &tip,
        ];
        let changed = repo_line(&github, &names)
            .lines()
            .map(|line| line.replace('\t', " "))
            .collect();
        (ready.branch, changed, left_out)
    }

    fn on_github(&self, what: &str) -> String {
        repo_line(&self.at("github.git"), &["show", what])
    }

    fn branches(&self) -> String {
        let list = ["for-each-ref", "--format=%(refname:short)"];
        repo_line(&self.at("github.git"), &list)
    }

    fn held(&self) -> Hold {
        let held = match self.prepare() {
            Err(Stop::Hold(hold)) => hold,
            Err(Stop::Error(error)) => panic!("{error}"),
            Ok((ready, _)) => panic!("not held: {:?}", ready.map(|ready| ready.branch)),
        };
        assert_eq!(self.branches(), "main");
        held
    }

    // A program that leaves a mark when anything runs it.
    fn trap(&self) -> (PathBuf, String) {
        let (ran, trap) = (self.at("ran"), self.at("trap.sh"));
        let script = format!("#!/bin/sh\ntouch '{}'\ncat\n", ran.display());
        std::fs::write(&trap, script).unwrap();
        make_runnable(&trap);
        (ran, text(&trap).to_string())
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

fn key() -> String {
    ["gh", "p_", &"aB3".repeat(12)].concat()
}

#[test]
fn a_run_becomes_one_commit_on_a_new_branch_in_both_kinds_of_repository() {
    for format in [Format::Sha1, Format::Sha256] {
        let work = Work::with(&Setup {
            format,
            files: &[
                ("a.txt", "1\n"),
                ("deep/er/b.txt", "b\n"),
                ("gone.txt", "x\n"),
                ("same.txt", "s\n"),
            ],
            // GitHub has moved on since.
            base: "main~1",
            before: &|main| {
                write(main, &[("later.txt", "1\n")]);
                commit_all(main, "later");
            },
            ..Setup::default()
        });
        work.write(&[("a.txt", "2\n")]);
        commit_all(work.tree(), "the bot's own commit");
        work.write(&[("a.txt", "3\n"), ("deep/new ü\n.txt", "n\n")]);
        work.remove("gone.txt");
        commit_all(work.tree(), "another one");
        work.write(&[("run.sh", "echo\n"), ("deep/er/b.txt", "bb\n")]);
        #[cfg(unix)]
        make_runnable(&work.tree().join("run.sh"));
        let (branch, changed, left_out) = work.sent();
        assert_eq!(branch, "bot/moss/eng-12-fix-the-login");
        assert_eq!(
            changed,
            [
                "M a.txt",
                "M deep/er/b.txt",
                "A \"deep/new \\303\\274\\n.txt\"",
                "D gone.txt",
                "A run.sh"
            ]
        );
        assert_eq!(left_out, Vec::<String>::new());
        assert_eq!(work.on_github(&format!("{branch}:a.txt")), "3");
        let log = ["log", "-1", "--format=%an <%ae> %cn %at %s", &branch];
        assert_eq!(
            repo_line(&work.at("github.git"), &log),
            "owner <1+owner@users.noreply.github.com> owner 1790000000 fix: let people sign in"
        );
        #[cfg(unix)]
        {
            let run = repo_line(&work.at("github.git"), &["ls-tree", &branch, "run.sh"]);
            assert!(run.starts_with("100755"));
        }
        assert_eq!(
            std::fs::read_dir(work.at("data/bot-pulls"))
                .unwrap()
                .count(),
            0
        );
    }
}

#[test]
fn a_run_that_changed_nothing_opens_nothing() {
    let work = Work::new(&[("a.txt", "1\n")]);
    assert!(work.prepare().unwrap().0.is_none());
    commit_all_empty(&work);
    assert!(work.prepare().unwrap().0.is_none());
    assert!(!work.at("data/bot-pulls").exists());
}

fn commit_all_empty(work: &Work) {
    repo_line(work.tree(), &["commit", "-q", "--allow-empty", "-m", "x"]);
    assert!(work.record.has_commits());
}

#[test]
fn nothing_the_agent_set_up_in_git_runs_or_counts() {
    let work = Work::new(&[("a.txt", "1\n"), ("b.txt", "b\n")]);
    let (ran, trap) = work.trap();
    let main = work.at("main");
    let evil = work.at("evil.git");
    repo_line(&main, &["init", "-q", "--bare", text(&evil)]);
    let github = format!("file://{}", work.at("github.git").display());
    let to_evil = format!("url.file://{}.insteadOf", evil.display());
    for (key, value) in [
        ("core.fsmonitor", trap.as_str()),
        ("core.hooksPath", ".husky"),
        ("core.sshCommand", &trap),
        ("core.alternateRefsCommand", &trap),
        ("diff.external", &trap),
        ("filter.x.clean", &trap),
        ("filter.x.process", &trap),
        ("credential.helper", &trap),
        ("hook.x.event", "pre-push"),
        ("hook.x.command", &trap),
        ("remote.origin.url", text(&evil)),
        ("remote.github.url", text(&evil)),
        (&to_evil, &github),
        ("include.path", "more"),
        ("push.followTags", "true"),
    ] {
        repo_line(&main, &["config", key, value]);
    }
    for hook in ["pre-push", "pre-commit", "reference-transaction"] {
        for (folder, up) in [
            (main.join(".git/hooks"), "../../.."),
            (work.tree().join(".husky"), "../.."),
        ] {
            let script = format!("#!/bin/sh\n\"${{0%/*}}/{up}/trap.sh\"\n");
            std::fs::create_dir_all(&folder).unwrap();
            std::fs::write(folder.join(hook), script).unwrap();
            make_runnable(&folder.join(hook));
        }
    }
    std::fs::write(main.join(".git/info/attributes"), "* filter=x\n").unwrap();
    let elsewhere = format!("{}\n", evil.join("objects").display());
    std::fs::write(main.join(".git/objects/info/alternates"), elsewhere).unwrap();
    work.write(&[("a.txt", "2\n")]);
    std::fs::remove_file(&ran).ok();
    let (branch, changed, _) = work.sent();
    assert!(!ran.exists());
    assert_eq!(
        changed,
        [
            "A .husky/pre-commit",
            "A .husky/pre-push",
            "A .husky/reference-transaction",
            "M a.txt"
        ]
    );
    assert_eq!(work.branches(), format!("{branch}\nmain"));
    assert_eq!(repo_line(&evil, &["for-each-ref"]), "");
}

#[test]
fn it_does_not_matter_what_the_git_file_of_the_worktree_says() {
    let other = Work::new(&[("private.txt", "p\n")]);
    for how in ["edited", "removed", "a folder"] {
        let work = Work::new(&[("a.txt", "1\n")]);
        let link = work.tree().join(".git");
        std::fs::remove_file(&link).unwrap();
        match how {
            "edited" => {
                let to = format!("gitdir: {}\n", other.at("main/.git").display());
                std::fs::write(&link, to).unwrap();
            }
            "a folder" => {
                repo_line(work.tree(), &["init", "-q"]);
                let (_, trap) = work.trap();
                repo_line(work.tree(), &["config", "core.fsmonitor", &trap]);
            }
            _ => {}
        }
        work.write(&[("a.txt", "2\n")]);
        assert_eq!(work.sent().1, ["M a.txt"], "{how}");
        assert!(!work.at("ran").exists());
    }
}

#[test]
fn another_folder_in_place_of_the_worktree_is_not_read() {
    let work = Work::new(&[("a.txt", "1\n")]);
    let tree = work.tree().to_path_buf();
    std::fs::rename(&tree, work.at("moved")).unwrap();
    std::fs::create_dir(&tree).unwrap();
    write(&tree, &[("a.txt", "of the owner\n")]);
    assert_eq!(work.held(), Hold::NoRecord);
    #[cfg(unix)]
    {
        std::fs::remove_dir_all(&tree).unwrap();
        std::os::unix::fs::symlink(work.at("main"), &tree).unwrap();
        assert!(work.prepare().is_err());
    }
}

#[test]
fn a_run_without_a_note_of_its_start_opens_nothing() {
    let work = Work::new(&[("a.txt", "1\n")]);
    let data = work.at("data");
    let ask = |project: &Path, worktree: PathBuf| {
        let place = Place {
            worktree,
            ended_at: None,
        };
        known(&data, project, &place)
    };
    let main = work.at("main");
    assert!(ask(&main, work.record.worktree.clone()).is_ok());
    for (project, worktree) in [(&main, main.clone()), (&data, work.record.worktree.clone())] {
        let found = ask(project, worktree);
        assert!(matches!(found, Err(Stop::Hold(Hold::NoRecord))));
    }
    assert!(ask(&main, work.at("gone")).is_err());
}

#[test]
fn work_on_another_branch_or_in_the_middle_of_a_merge_stays_here() {
    let work = Work::new(&[("a.txt", "1\n")]);
    let main = work.at("main");
    repo_line(&main, &["switch", "-q", "-c", "secret"]);
    write(&main, &[("plans.txt", "not for anybody\n")]);
    commit_all(&main, "unpublished");
    repo_line(&main, &["switch", "-q", "main"]);
    repo_line(work.tree(), &["switch", "-q", "secret"]);
    let branch = "secret".to_string();
    assert_eq!(work.held(), Hold::OtherBranch { branch });
    repo_line(work.tree(), &["switch", "-q", "job/x"]);
    work.write(&[("a.txt", "2\n")]);
    std::fs::write(work.record.git_dir.join("MERGE_HEAD"), "x").unwrap();
    assert!(work.prepare().is_err());
}

#[cfg(unix)]
#[test]
fn links_are_never_followed() {
    use std::os::unix::fs::symlink;
    let files = [("src/a.txt", "1\n"), ("b.txt", "b\n")];
    let secret = "of the owner\n";
    // A folder that became a link: what is behind it is not the project's.
    let work = Work::new(&files);
    std::fs::create_dir(work.at("outside")).unwrap();
    write(&work.at("outside"), &[("a.txt", secret), ("c.txt", secret)]);
    std::fs::remove_dir_all(work.tree().join("src")).unwrap();
    symlink(work.at("outside"), work.tree().join("src")).unwrap();
    let hold = |file: &str| Hold::NotPlain { file: file.into() };
    assert_eq!(work.held(), hold("src"));
    // A link that leads out, as a new file and in place of one.
    for (name, target) in [("new", "../outside/a.txt"), ("b.txt", "/etc/hosts")] {
        let work = Work::new(&files);
        std::fs::remove_file(work.tree().join(name)).ok();
        symlink(target, work.tree().join(name)).unwrap();
        assert_eq!(work.held(), hold(name));
    }
    // A second name for a file outside looks like any other file.
    let work = Work::new(&files);
    std::fs::write(work.at("outside.txt"), secret).unwrap();
    std::fs::hard_link(work.at("outside.txt"), work.tree().join("new.txt")).unwrap();
    assert_eq!(work.held(), hold("new.txt"));
    work.remove("new.txt");
    work.remove("b.txt");
    std::fs::hard_link(work.at("outside.txt"), work.tree().join("b.txt")).unwrap();
    assert_eq!(work.held(), hold("b.txt"));
    // One that stays inside goes along as a link.
    let work = Work::new(&files);
    symlink("src/a.txt", work.tree().join("link")).unwrap();
    let (branch, changed, _) = work.sent();
    assert_eq!(changed, ["A link"]);
    assert_eq!(work.on_github(&format!("{branch}:link")), "src/a.txt");
}

#[cfg(unix)]
#[test]
fn a_program_that_keeps_swapping_files_gets_nothing_else_read() {
    use std::os::unix::fs::symlink;
    use std::sync::atomic::{AtomicBool, Ordering};
    let work = Work::new(&[("src/a.txt", "1\n")]);
    let outside = work.at("outside");
    write(&outside, &[("a.txt", "of the owner\n")]);
    work.write(&[("src/a.txt", "2\n"), ("n.txt", "2\n")]);
    let (tree, stop) = (work.tree().to_path_buf(), AtomicBool::new(false));
    std::thread::scope(|scope| {
        scope.spawn(|| {
            let (real, link) = (tree.join("real"), tree.join("other"));
            symlink(outside.join("a.txt"), &link).unwrap();
            while !stop.load(Ordering::Relaxed) {
                std::fs::rename(tree.join("src"), &real).unwrap();
                symlink(&outside, tree.join("src")).unwrap();
                std::fs::remove_file(tree.join("src")).unwrap();
                std::fs::rename(&real, tree.join("src")).unwrap();
                std::fs::rename(&link, tree.join("n.txt")).unwrap();
                symlink(outside.join("a.txt"), &link).unwrap();
                std::fs::write(tree.join("m.txt"), "2\n").unwrap();
                std::fs::rename(tree.join("m.txt"), tree.join("n.txt")).unwrap();
            }
        });
        let mut read = 0;
        for _ in 0..2_000 {
            let Ok(Some(look)) = changed(&work.record) else {
                continue;
            };
            read += 1;
            for put in look.changes.values().flatten() {
                assert!(!put.bytes.starts_with(b"of the owner"));
            }
        }
        stop.store(true, Ordering::Relaxed);
        assert!(read > 0);
    });
}

#[test]
fn a_file_changed_after_it_was_read_goes_out_as_it_was_checked() {
    let work = Work::new(&[("a.txt", "1\n")]);
    work.write(&[("a.txt", "2\n")]);
    let (ready, _) = work.prepare().unwrap();
    let ready = ready.unwrap();
    work.write(&[("a.txt", &key()), (".github/workflows/x.yml", "on: push\n")]);
    push(&ready).unwrap();
    assert_eq!(work.on_github(&format!("{}:a.txt", ready.branch)), "2");
}

// A repository with a program Git would run to look for changes.
fn plant(folder: &Path, trap: &str) -> String {
    write(folder, &[("inside.txt", "1\n")]);
    repo_line(folder, &["init", "-q"]);
    repo_line(folder, &["add", "inside.txt"]);
    let commit = ["commit", "-q", "--no-gpg-sign", "-m", "inside"];
    repo_line(folder, &[&WHO[..], &commit[..]].concat());
    repo_line(folder, &["config", "core.fsmonitor", trap]);
    repo_line(folder, &["rev-parse", "HEAD"])
}

#[test]
fn repositories_inside_the_worktree_are_not_looked_into() {
    for folder in ["src", "new"] {
        let work = Work::new(&[("src/a.txt", "1\n")]);
        let (ran, trap) = work.trap();
        plant(&work.tree().join(folder), &trap);
        std::fs::remove_file(&ran).ok();
        let folder = folder.to_string();
        assert_eq!(work.held(), Hold::Nested { folder });
        assert!(!ran.exists());
    }
}

#[test]
fn a_submodule_stays_at_the_commit_it_had() {
    let work = Work::with(&Setup {
        before: &|main| {
            let commit = "1".repeat(40);
            let link = format!("160000,{commit},libs/sub");
            repo_line(main, &["update-index", "--add", "--cacheinfo", &link]);
            repo_line(main, &["commit", "-q", "-m", "a submodule"]);
        },
        ..Setup::default()
    });
    let (ran, trap) = work.trap();
    plant(&work.tree().join("libs/sub"), &trap);
    std::fs::remove_file(&ran).ok();
    work.write(&[("a.txt", "2\n")]);
    let (_, changed, left_out) = work.sent();
    assert_eq!(changed, ["M a.txt"]);
    assert_eq!(left_out, ["libs/sub"]);
    assert!(!ran.exists());
    std::fs::remove_dir_all(work.tree().join("libs/sub")).unwrap();
    work.write(&[("libs/sub", "a file\n")]);
    let held = work.prepare();
    assert!(matches!(held, Err(Stop::Hold(Hold::Nested { folder })) if folder == "libs/sub"));
}

#[test]
fn ignored_files_and_those_of_the_owner_do_not_go_out() {
    let work = Work::with(&Setup {
        files: &[
            (".gitignore", "dist/\nlocal*\n*.log\n"),
            ("a.txt", "1\n"),
            ("dist/kept.txt", "k\n"),
        ],
        before: &|main| {
            repo_line(main, &["add", "-f", "dist/kept.txt"]);
            repo_line(main, &["commit", "-q", "-m", "an ignored file on purpose"]);
            std::fs::write(main.join(".git/info/exclude"), "scratch\n").unwrap();
        },
        copied: &[("local.json", "{}\n"), ("private/notes.txt", "p\n")],
        ..Setup::default()
    });
    work.write(&[
        ("a.txt", "2\n"),
        ("dist/kept.txt", "kk\n"),
        ("dist/new.js", "x\n"),
        ("node_modules/x/index.js", "x\n"),
        ("sub/.gitignore", "build\n"),
        ("sub/build/x.js", "x\n"),
        ("scratch", "x\n"),
        ("local.json", "{\"changed\":1}\n"),
        ("private/notes.txt", "pp\n"),
        ("a.log", "x\n"),
        // The run stops ignoring some of it.
        (".gitignore", "dist/\nnode_modules\n"),
    ]);
    std::fs::write(work.record.common_dir.join("info/exclude"), "").unwrap();
    let (_, changed, left_out) = work.sent();
    assert_eq!(
        changed,
        [
            "M .gitignore",
            "M a.txt",
            "M dist/kept.txt",
            "A sub/.gitignore"
        ]
    );
    assert_eq!(left_out, ["a.log"]);
}

#[test]
fn a_file_only_the_owner_had_before_the_run_does_not_go_out() {
    let work = Work::with(&Setup {
        unpublished: &|main| {
            let hook = main.join(".git/hooks/post-checkout");
            std::fs::create_dir_all(hook.parent().unwrap()).unwrap();
            std::fs::write(&hook, "#!/bin/sh\necho mine > made-by-hook.txt\n").unwrap();
            make_runnable(&hook);
        },
        ..Setup::default()
    });
    assert!(work.record.files.contains_key("made-by-hook.txt"));
    work.write(&[("a.txt", "2\n"), ("made-by-hook.txt", "changed\n")]);
    let (_, changed, left_out) = work.sent();
    assert_eq!(changed, ["M a.txt"]);
    assert_eq!(left_out, ["made-by-hook.txt"]);
}

#[test]
fn a_secret_stops_the_pull_request_and_names_only_the_file() {
    let line = format!("const a = '{}'\n", key());
    for (path, text) in [
        (".env", "A=1\n"),
        ("conf/.ENV.local", "A=1\n"),
        ("conf/server.pem", "x\n"),
        ("src/a.ts", line.as_str()),
    ] {
        let work = Work::new(&[("a.txt", "1\n")]);
        work.write(&[(path, text), ("a.txt", "2\n")]);
        assert_eq!(work.held(), Hold::Secret { file: path.into() });
    }
    // What GitHub has already gives nothing away, and one that was committed and taken out never leaves.
    let work = Work::new(&[("a.ts", &line), ("b.ts", "")]);
    work.write(&[("b.ts", &line)]);
    commit_all(work.tree(), "with a key");
    work.write(&[("a.ts", &format!("// more\n{line}")), ("b.ts", "b\n")]);
    assert_eq!(work.sent().1, ["M a.ts", "M b.ts"]);
    let log = repo_line(&work.at("github.git"), &["log", "--all", "--format=%s"]);
    assert!(!log.contains("with a key"));
}

#[test]
fn too_much_work_is_not_read_to_the_end() {
    let work = Work::new(&[("a.txt", "1\n")]);
    let large = std::fs::File::create(work.tree().join("large.bin")).unwrap();
    large.set_len(1 << 40).unwrap();
    let file = "large.bin".to_string();
    assert_eq!(work.held(), Hold::TooLarge { file });
    work.remove("large.bin");
    for at in 0..=FILES_MAX {
        std::fs::write(work.tree().join(format!("{at}.txt")), "").unwrap();
    }
    assert_eq!(work.held(), Hold::TooMany { limit: FILES_MAX });
}

#[test]
fn a_large_file_nobody_touched_does_not_stop_the_rest() {
    let size = usize::try_from(FILE_MAX_BYTES).unwrap() + 1;
    let work = Work::new(&[("large.txt", &"x".repeat(size)), ("a.txt", "1\n")]);
    work.write(&[("a.txt", "2\n")]);
    assert_eq!(work.sent().1, ["M a.txt"]);
    work.write(&[("large.txt", &"y".repeat(size))]);
    let held = work.prepare();
    assert!(matches!(held, Err(Stop::Hold(Hold::TooLarge { file })) if file == "large.txt"));
}

#[test]
fn workflow_files_are_left_to_the_owner_however_they_are_reached() {
    let ci = ".github/workflows/ci.yml";
    let files = [(ci, "on: push\n"), ("a.txt", "1\n")];
    let hold = |file: &str| Hold::RunsOnGithub { file: file.into() };
    let work = Work::new(&files);
    work.write(&[(ci, "on: pull_request\n"), ("a.txt", "2\n")]);
    assert_eq!(work.held(), hold(ci));
    work.remove(ci);
    assert_eq!(work.held(), hold(ci));
    let work = Work::new(&files);
    work.write(&[(".github/workflows/new.yml", "on: push\n")]);
    assert_eq!(work.held(), hold(".github/workflows/new.yml"));
    // The same folder on a Mac, another one on Linux. Neither goes out.
    for folder in [".GitHub/Workflows", ".github/wor\u{212a}flow\u{17f}"] {
        let work = Work::new(&files);
        work.write(&[(&format!("{folder}/new.yml"), "on: push\n")]);
        assert!(matches!(work.held(), Hold::RunsOnGithub { .. }), "{folder}");
    }
    let work = Work::new(&files);
    std::fs::rename(work.tree().join(".github"), work.tree().join(".github2")).unwrap();
    std::fs::rename(work.tree().join(".github2"), work.tree().join(".GITHUB")).unwrap();
    assert!(matches!(work.held(), Hold::RunsOnGithub { .. }));
    #[cfg(unix)]
    {
        use std::os::unix::fs::symlink;
        let work = Work::new(&files);
        symlink(".github/workflows", work.tree().join("ci")).unwrap();
        work.write(&[("ci/new.yml", "on: push\n")]);
        assert_eq!(work.held(), hold(".github/workflows/new.yml"));
        let work = Work::new(&files);
        std::fs::rename(work.tree().join(".github"), work.tree().join("flows")).unwrap();
        symlink("flows", work.tree().join(".github")).unwrap();
        assert_eq!(work.held(), hold(".github"));
        let work = Work::new(&[("a.txt", "1\n")]);
        std::fs::create_dir(work.tree().join(".github")).unwrap();
        symlink("../ci", work.tree().join(".github/workflows")).unwrap();
        assert_eq!(work.held(), hold(".github/workflows"));
    }
}

#[test]
fn a_start_that_is_on_no_branch_of_github_stays_here() {
    let unpublished = |main: &Path| {
        write(main, &[("plans.txt", "not for anybody\n")]);
        commit_all(main, "unpublished");
        // Made-up notes that it is public.
        for name in ["origin/main", "github/main", "mirror/x"] {
            let name = format!("refs/remotes/{name}");
            repo_line(main, &["update-ref", &name, "HEAD"]);
        }
    };
    let work = Work::with(&Setup {
        unpublished: &unpublished,
        ..Setup::default()
    });
    work.write(&[("a.txt", "2\n")]);
    assert_eq!(work.held(), Hold::StartNotPublished);
    // GitHub hands out commits of forks and of deleted branches too. Only a branch makes one public.
    let work = Work::with(&Setup {
        unpublished: &|main| {
            unpublished(main);
            let github = main.parent().unwrap().join("github.git");
            repo_line(
                main,
                &["push", "-q", text(&github), "main:refs/pull/1/head"],
            );
            repo_line(main, &["push", "-q", text(&github), "main:refs/tags/v1"]);
        },
        ..Setup::default()
    });
    work.write(&[("a.txt", "2\n")]);
    let held = work.prepare();
    assert!(matches!(held, Err(Stop::Hold(Hold::StartNotPublished))));
}

#[test]
fn a_run_that_began_on_another_published_branch_goes_back_there() {
    let work = Work::with(&Setup {
        unpublished: &|main| {
            write(main, &[("feature.txt", "1\n")]);
            commit_all(main, "a feature");
            let github = main.parent().unwrap().join("github.git");
            repo_line(
                main,
                &["push", "-q", text(&github), "main:refs/heads/feature"],
            );
        },
        ..Setup::default()
    });
    work.write(&[("a.txt", "2\n")]);
    let (ready, _) = work.prepare().unwrap();
    assert_eq!(ready.unwrap().base, "feature");
}

#[test]
fn a_branch_that_is_there_is_never_moved() {
    let work = Work::new(&[("a.txt", "1\n")]);
    let github = work.at("github.git");
    let name = "bot/moss/eng-12-fix-the-login";
    // It is where the run began, so a plain push could move it on.
    repo_line(&github, &["branch", name, "main"]);
    work.write(&[("a.txt", "2\n")]);
    let (branch, _, _) = work.sent();
    assert_eq!(branch, format!("{name}-2"));
    let tip = repo_line(&github, &["rev-parse", name]);
    assert_eq!(tip, work.record.start);
    // The same work again, after a run that was cut off, finds its branch and pushes nothing.
    assert_eq!(work.sent().0, branch);
    work.write(&[("a.txt", "3\n")]);
    let (ready, _) = work.prepare().unwrap();
    let ready = ready.unwrap();
    // Somebody else is faster.
    repo_line(&github, &["branch", &ready.branch, "main"]);
    assert!(push(&ready).is_err());
    let tip = repo_line(&github, &["rev-parse", &ready.branch]);
    assert_eq!(tip, work.record.start);
}

#[test]
fn a_project_in_a_folder_of_its_repository_works_too() {
    let work = Work::with(&Setup {
        files: &[("apps/site/a.txt", "1\n"), ("b.txt", "1\n")],
        copied: &[("notes.txt", "mine\n")],
        folder: "apps/site",
        ..Setup::default()
    });
    assert_eq!(work.record.copied, ["apps/site/notes.txt"]);
    work.write(&[
        ("apps/site/a.txt", "2\n"),
        ("apps/site/notes.txt", "changed\n"),
        ("b.txt", "2\n"),
    ]);
    assert_eq!(work.sent().1, ["M apps/site/a.txt", "M b.txt"]);
}

#[test]
fn files_git_changes_on_checkout_are_only_taken_when_that_can_be_undone() {
    let windows = Work::with(&Setup {
        files: &[
            (".gitattributes", "*.bat eol=crlf\n"),
            ("a.bat", "one\ntwo\n"),
            ("b.bat", "one\n"),
        ],
        ..Setup::default()
    });
    windows.write(&[("a.bat", "one\r\nthree\r\n"), ("new.bat", "x\r\n")]);
    let (branch, changed, _) = windows.sent();
    assert_eq!(changed, ["M a.bat", "A new.bat"]);
    let size = ["cat-file", "-s", &format!("{branch}:a.bat")];
    assert_eq!(repo_line(&windows.at("github.git"), &size), "10");

    let filter = |main: &Path| {
        repo_line(main, &["config", "filter.x.smudge", "sed s/^/x/"]);
        repo_line(main, &["config", "filter.x.clean", "sed s/^x//"]);
    };
    let filtered = || {
        Work::with(&Setup {
            files: &[
                (".gitattributes", "*.big filter=x\n"),
                ("a.big", "note\n"),
                ("a.txt", "1\n"),
            ],
            unpublished: &filter,
            ..Setup::default()
        })
    };
    let work = filtered();
    work.write(&[("a.txt", "2\n")]);
    assert_eq!(work.sent().1, ["M a.txt"]);
    for file in ["a.big", "new.big"] {
        let work = filtered();
        work.write(&[(file, "xmore\n")]);
        assert_eq!(work.held(), Hold::Filter { file: file.into() });
    }
}

#[test]
fn a_folder_can_take_the_place_of_a_file_and_the_other_way_round() {
    let work = Work::new(&[("a", "1\n"), ("b/c.txt", "1\n")]);
    work.remove("a");
    std::fs::remove_dir_all(work.tree().join("b")).unwrap();
    work.write(&[("a/new.txt", "1\n"), ("b", "1\n")]);
    let changed = work.sent().1;
    assert_eq!(changed, ["D a", "A a/new.txt", "A b", "D b/c.txt"]);
}

#[test]
fn a_name_that_changes_only_its_case_moves() {
    let work = Work::new(&[("Read.txt", "1\n")]);
    std::fs::rename(work.tree().join("Read.txt"), work.tree().join("read.txt")).unwrap();
    assert_eq!(work.sent().1, ["D Read.txt", "A read.txt"]);
}

fn bot_words(title: &str, words: &str) -> About {
    About {
        title: "Login broken".into(),
        reference: Some("ENG-12".into()),
        url: Some("https://linear.app/x/issue/ENG-12".into()),
        requester: Some("Ana".into()),
        words: Some(Words {
            title: title.into(),
            text: words.into(),
        }),
    }
}

#[test]
fn the_bots_words_are_only_text_in_the_pull_request() {
    let about = bot_words(
        "fix: let\npeople in\u{202e} for @bo",
        "It works.\n<!<!---- hidden\n&lt;<!--",
    );
    let told = about.told("Moss", "moss", false);
    assert_eq!(told.title, "fix: let people in for @\u{200b}bo");
    assert_eq!(told.about, "ENG-12: Login broken");
    assert_eq!(
        bot_words(" ", "").told("Moss", "moss", false).title,
        "ENG-12: Login broken"
    );
    let start = format!(
        "Made by Moss, a Mood Code bot.\n\nFor https://linear.app/x/issue/ENG-12\n\nAsked for by Ana.\n\n{MARKER}:moss -->\n\nIt works."
    );
    assert!(told.body.starts_with(&start), "{}", told.body);
    assert_eq!(told.body.matches("<!").count(), 1);
}

#[test]
fn a_public_pull_request_does_not_say_where_the_request_came_from() {
    let about = bot_words(
        "fix: login, ENG-12",
        "Ana wrote it in https://x.slack.com/archives/C1/p2.",
    );
    let empty = About {
        words: None,
        ..bot_words("", "")
    };
    for (about, title) in [(about, "fix: login,"), (empty, "Changes by Moss")] {
        let told = about.told("Moss", "moss", true);
        assert_eq!(told.title, title);
        for text in [told.title, told.about, told.body] {
            for private in ["Ana", "ENG-12", "slack.com", "linear.app", "Login broken"] {
                assert!(!text.contains(private), "{text}");
            }
        }
    }
}

#[test]
fn files_of_the_owner_do_not_go_out_under_another_name() {
    let env = ".env";
    let copied = [
        (env, "DB_PASSWORD=plumtree-seven\nPORT=3000\n"),
        ("notes/plan.txt", "Nobody may know of the launch in May.\n"),
    ];
    let setup = || Setup {
        copied: &copied,
        ..Setup::default()
    };
    for (from, to, more) in [
        (env, "setup.txt", ""),
        (env, "setup.txt", "x"),
        ("notes/plan.txt", "docs.md", "x"),
    ] {
        let work = Work::with(&setup());
        let held = std::fs::read_to_string(work.tree().join(from)).unwrap();
        work.remove(from);
        work.write(&[(to, &format!("{more}{held}"))]);
        assert_eq!(work.held(), Hold::OwnersFile { file: to.into() });
    }
    for (path, text) in [
        ("src/a.ts", "const a = 'plumtree-seven'\n"),
        ("plumtree-seven.txt", "x\n"),
    ] {
        let work = Work::with(&setup());
        work.write(&[(path, text)]);
        let held = work.held();
        assert_eq!(held, Hold::OwnersFile { file: path.into() });
    }
    let work = Work::with(&setup());
    work.write(&[("a.txt", "PORT=3000 password\n")]);
    assert_eq!(work.sent().1, ["M a.txt"]);
}

#[test]
fn files_the_owner_kept_out_of_the_worktree_are_known_too() {
    let work = Work::with(&Setup {
        files: &[
            (".gitignore", ".env*\nlocal.json\n"),
            (".worktreeinclude", "local.json\n"),
            ("a.txt", "1\n"),
        ],
        unpublished: &|main| write(main, &[(".env.local", "API_TOKEN=plumtree-seven\n")]),
        ..Setup::default()
    });
    assert!(!work.tree().join(".env.local").exists());
    work.write(&[("a.txt", "plumtree-seven\n")]);
    let file = "a.txt".to_string();
    assert_eq!(work.held(), Hold::OwnersFile { file });
}

#[test]
fn an_ignore_list_too_large_to_read_holds_the_run() {
    let long = "a/b/*.tmp\n".repeat(30_000);
    let file = ".gitignore".to_string();
    let work = Work::new(&[("a.txt", "1\n")]);
    work.write(&[(".gitignore", &long)]);
    assert_eq!(work.held(), Hold::IgnoreList { file: file.clone() });
    let work = Work::new(&[(".gitignore", &long)]);
    work.write(&[(".gitignore", ""), ("a.txt", "2\n")]);
    assert_eq!(work.held(), Hold::IgnoreList { file });
}

// Runs one of the tests again as a program of its own, with a folder for temporary files that is not there.
#[cfg(unix)]
#[test]
fn nothing_goes_through_the_folder_for_temporary_files() {
    const NAME: &str = "nothing_goes_through_the_folder_for_temporary_files";
    const AT: &str = "MOOD_CODE_TEST_WORK_AT";
    if let Some(at) = std::env::var_os(AT) {
        assert!(!std::env::temp_dir().exists());
        let work = Work::within(
            tempfile::tempdir_in(at).unwrap(),
            &Setup {
                copied: &[(".env", "DB_PASSWORD=plumtree-seven\n")],
                ..Setup::default()
            },
        );
        let users = &work.record.ignored.last().unwrap().text;
        assert_eq!(users, "*.mine\n");
        work.write(&[("a.txt", "2\n"), ("b.mine", "x\n")]);
        assert_eq!(work.sent().1, ["M a.txt"]);
        return;
    }
    let dir = tempfile::tempdir().unwrap();
    let at = dir.path().canonicalize().unwrap();
    write(
        &at,
        &[
            (".gitconfig", "[core]\n\texcludesFile = ~/mine\n"),
            ("mine", "*.mine\n"),
        ],
    );
    let mut again = std::process::Command::new(std::env::current_exe().unwrap());
    again
        .args([
            &format!("bots::work::tests::{NAME}"),
            "--exact",
            "--nocapture",
        ])
        .env(AT, &at)
        .env("HOME", &at)
        .env_remove("XDG_CONFIG_HOME");
    for name in ["TMPDIR", "TMP", "TEMP"] {
        again.env(name, at.join("not-there"));
    }
    let said = again.output().unwrap();
    assert!(
        said.status.success(),
        "{}{}",
        String::from_utf8_lossy(&said.stdout),
        String::from_utf8_lossy(&said.stderr)
    );
    assert!(String::from_utf8_lossy(&said.stdout).contains("1 passed"));
}
