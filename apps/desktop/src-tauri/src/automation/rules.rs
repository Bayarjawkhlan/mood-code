use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use super::github::events::same_repo;
use crate::agents::ApprovalKind;
use crate::agents::approval::{ApprovalFacts, is_single_command};

// What may follow the options of an allowed command.
#[derive(Clone, Copy)]
enum Rest {
    // Files, revisions and numbers inside the run's folder.
    Local,
    // A configured remote and plain branch names. Any other remote can be a folder or address that runs programs.
    Remote,
    Number,
}

#[derive(Clone, Copy)]
struct Allowed {
    prefix: &'static [&'static str],
    flags: &'static [&'static str],
    // Options that take a value, as `--name value` or `--name=value`.
    valued: &'static [&'static str],
    rest: Rest,
}

const DIFF_FLAGS: &[&str] = &[
    "--stat",
    "--shortstat",
    "--numstat",
    "--name-only",
    "--name-status",
    "--summary",
    "--patch",
    "-p",
    "--no-patch",
    "-s",
    "--cached",
    "--staged",
    "--no-color",
    "--no-ext-diff",
    "-w",
    "-b",
];
const LOG_FLAGS: &[&str] = &[
    "--stat",
    "--shortstat",
    "--name-only",
    "--name-status",
    "--patch",
    "-p",
    "--no-patch",
    "-s",
    "--no-color",
    "--no-ext-diff",
    "--oneline",
    "--graph",
    "--decorate",
    "--all",
    "--merges",
    "--no-merges",
    "--reverse",
    "--first-parent",
];
const LOG_VALUED: &[&str] = &[
    "-n",
    "--max-count",
    "--since",
    "--until",
    "--after",
    "--before",
    "--author",
    "--grep",
];
const GH_READ: &[&str] = &["--repo", "-R", "--json"];
const GH_LIST: &[&str] = &[
    "--repo",
    "-R",
    "--json",
    "--limit",
    "-L",
    "--state",
    "-s",
    "--label",
    "-l",
    "--author",
    "-A",
    "--assignee",
    "-a",
    "--search",
    "-S",
    "--branch",
    "-b",
    "--workflow",
    "-w",
    "--status",
];

// The only commands a rule may cover by their start. Every option is named here: an unknown or shortened one can start
// a program or write a file, so it falls back to asking. Runners of a project's scripts (npm, cargo, make) are left out,
// because each of them has options that run something else.
const ALLOWED: &[Allowed] = &[
    Allowed {
        prefix: &["git", "status"],
        flags: &[
            "--short",
            "-s",
            "--branch",
            "-b",
            "-sb",
            "--porcelain",
            "--long",
        ],
        valued: &[],
        rest: Rest::Local,
    },
    Allowed {
        prefix: &["git", "diff"],
        flags: DIFF_FLAGS,
        valued: &[],
        rest: Rest::Local,
    },
    Allowed {
        prefix: &["git", "log"],
        flags: LOG_FLAGS,
        valued: LOG_VALUED,
        rest: Rest::Local,
    },
    Allowed {
        prefix: &["git", "show"],
        flags: LOG_FLAGS,
        valued: &[],
        rest: Rest::Local,
    },
    Allowed {
        prefix: &["git", "add"],
        flags: &[
            "--all",
            "-A",
            "--update",
            "-u",
            "--dry-run",
            "-n",
            "--verbose",
            "-v",
        ],
        valued: &[],
        rest: Rest::Local,
    },
    Allowed {
        prefix: &["git", "commit"],
        flags: &[
            "--all",
            "-a",
            "--quiet",
            "-q",
            "--signoff",
            "-s",
            "--no-edit",
        ],
        valued: &["--message", "-m", "-am"],
        rest: Rest::Local,
    },
    Allowed {
        prefix: &["git", "push"],
        flags: &[
            "--set-upstream",
            "-u",
            "--tags",
            "--follow-tags",
            "--dry-run",
            "-n",
            "--quiet",
            "-q",
            "--verbose",
            "-v",
        ],
        valued: &[],
        rest: Rest::Remote,
    },
    Allowed {
        prefix: &["git", "fetch"],
        flags: &[
            "--all",
            "--prune",
            "-p",
            "--tags",
            "-t",
            "--quiet",
            "-q",
            "--verbose",
            "-v",
        ],
        valued: &[],
        rest: Rest::Remote,
    },
    Allowed {
        prefix: &["git", "pull"],
        flags: &[
            "--ff-only",
            "--rebase",
            "--no-rebase",
            "--prune",
            "-p",
            "--tags",
            "-t",
            "--quiet",
            "-q",
        ],
        valued: &[],
        rest: Rest::Remote,
    },
    Allowed {
        prefix: &["gh", "pr", "view"],
        flags: &["--comments", "-c"],
        valued: GH_READ,
        rest: Rest::Local,
    },
    Allowed {
        prefix: &["gh", "pr", "diff"],
        flags: &["--patch", "--name-only"],
        valued: GH_READ,
        rest: Rest::Local,
    },
    Allowed {
        prefix: &["gh", "pr", "checks"],
        flags: &["--required"],
        valued: GH_READ,
        rest: Rest::Local,
    },
    Allowed {
        prefix: &["gh", "pr", "list"],
        flags: &["--draft", "-d"],
        valued: GH_LIST,
        rest: Rest::Number,
    },
    Allowed {
        prefix: &["gh", "issue", "view"],
        flags: &["--comments", "-c"],
        valued: GH_READ,
        rest: Rest::Local,
    },
    Allowed {
        prefix: &["gh", "issue", "list"],
        flags: &[],
        valued: GH_LIST,
        rest: Rest::Number,
    },
    Allowed {
        prefix: &["gh", "run", "view"],
        flags: &["--log", "--log-failed", "--verbose", "-v", "--exit-status"],
        valued: &["--repo", "-R", "--json", "--job", "-j"],
        rest: Rest::Number,
    },
    Allowed {
        prefix: &["gh", "run", "list"],
        flags: &["--all", "-a"],
        valued: GH_LIST,
        rest: Rest::Number,
    },
    // Without `--repo`, so a comment stays in the repository the run works in.
    Allowed {
        prefix: &["gh", "pr", "comment"],
        flags: &[],
        valued: &["--body", "-b"],
        rest: Rest::Number,
    },
    Allowed {
        prefix: &["gh", "issue", "comment"],
        flags: &[],
        valued: &["--body", "-b"],
        rest: Rest::Number,
    },
];

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum RuleKind {
    Command { tool: String, command: String },
    CommandPrefix { tool: String, prefix: String },
    // Changes to files inside the run's own folders.
    Files { tool: String },
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StandingRule {
    pub id: String,
    pub created_at: i64,
    pub rule: RuleKind,
}

// The words the shell would make of one plain command; None when it holds a pattern or an open quote.
fn words_of(command: &str) -> Option<Vec<String>> {
    if !is_single_command(command) {
        return None;
    }
    let mut words = Vec::new();
    let mut word: Option<String> = None;
    let mut chars = command.chars();
    while let Some(char) = chars.next() {
        match char {
            ' ' | '\t' => words.extend(word.take()),
            '\'' => {
                let word = word.get_or_insert_default();
                loop {
                    match chars.next()? {
                        '\'' => break,
                        inner => word.push(inner),
                    }
                }
            }
            '"' => {
                let word = word.get_or_insert_default();
                loop {
                    match chars.next()? {
                        '"' => break,
                        '\\' => match chars.next()? {
                            escaped @ ('"' | '\\') => word.push(escaped),
                            other => word.extend(['\\', other]),
                        },
                        inner => word.push(inner),
                    }
                }
            }
            '\\' => word.get_or_insert_default().push(chars.next()?),
            // Inside a word these are git's own, as in `HEAD~1`; anywhere else the shell can expand them.
            '~' | '^'
                if word
                    .as_ref()
                    .is_some_and(|word| !word.is_empty() && !word.ends_with([':', '='])) =>
            {
                word.get_or_insert_default().push(char);
            }
            // A file can be named like an option, so a pattern can turn into one. `#` hides the rest.
            '*' | '?' | '[' | ']' | '~' | '#' | '!' | '^' => return None,
            char => word.get_or_insert_default().push(char),
        }
    }
    words.extend(word);
    Some(words)
}

impl Rest {
    fn takes(self, at: usize, word: &str) -> bool {
        match self {
            Self::Local => {
                !word.is_empty()
                    && !word.starts_with('/')
                    && !word.split('/').any(|part| part == "..")
            }
            Self::Remote if at == 0 => matches!(word, "origin" | "upstream"),
            // `:branch` deletes and `+branch` overwrites.
            Self::Remote => {
                !word.starts_with([':', '+'])
                    && word.chars().all(|c| {
                        c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.' | '/' | ':')
                    })
            }
            Self::Number => !word.is_empty() && word.chars().all(|c| c.is_ascii_digit()),
        }
    }
}

impl Allowed {
    fn covers(&self, words: &[String]) -> bool {
        let Some(rest) = words
            .get(..self.prefix.len())
            .filter(|start| start.iter().eq(self.prefix))
            .map(|_| &words[self.prefix.len()..])
        else {
            return false;
        };
        let mut rest = rest.iter();
        let mut only_names = false;
        let mut names = 0;
        while let Some(word) = rest.next() {
            if only_names || !word.starts_with('-') {
                if word.starts_with('-') || !self.rest.takes(names, word) {
                    return false;
                }
                names += 1;
            } else if word == "--" {
                only_names = true;
            } else if self.valued.contains(&word.as_str()) {
                // A value that looks like an option could be one, when the program reads its options another way.
                if rest.next().is_none_or(|value| value.starts_with('-')) {
                    return false;
                }
            } else if !self.flags.contains(&word.as_str())
                && !word
                    .split_once('=')
                    .is_some_and(|(name, _)| name.starts_with("--") && self.valued.contains(&name))
            {
                return false;
            }
        }
        true
    }
}

fn prefix_of(command: &str) -> Option<String> {
    let words = words_of(command)?;
    ALLOWED
        .iter()
        .find(|allowed| allowed.covers(&words))
        .map(|allowed| allowed.prefix.join(" "))
}

// Where a session that only reads may look.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Reach {
    pub projects: Vec<PathBuf>,
    pub repos: Vec<String>,
}

impl Reach {
    fn has_repo(&self, repo: &str) -> bool {
        self.repos.iter().any(|known| same_repo(known, repo))
    }

    // `gh` also takes an address in place of a number, and a search can name another repository.
    fn covers_gh(&self, words: &[String]) -> bool {
        let mut words = words.iter();
        while let Some(word) = words.next() {
            let repo = match word.as_str() {
                "--repo" | "-R" => words.next().map(String::as_str),
                word => word.strip_prefix("--repo="),
            };
            if repo.map_or(word.contains(':'), |repo| !self.has_repo(repo)) {
                return false;
            }
        }
        true
    }
}

// Whether the command only reads, inside the reach. `git -C` names a project there; nothing else may leave the folder.
pub fn only_reads(command: &str, reach: &Reach) -> bool {
    let Some(mut words) = words_of(command) else {
        return false;
    };
    if words.first().is_some_and(|word| word == "git")
        && words.get(1).is_some_and(|word| word == "-C")
    {
        let is_project = words.get(2).is_some_and(|path| {
            reach
                .projects
                .iter()
                .any(|project| project == Path::new(path))
        });
        if !is_project {
            return false;
        }
        words.drain(1..3);
    }
    let is_gh = words.first().is_some_and(|word| word == "gh");
    let reads = ALLOWED.iter().filter(|allowed| {
        matches!(
            allowed.prefix,
            ["git", "status" | "diff" | "log" | "show"]
                | [
                    "gh",
                    "pr" | "issue" | "run",
                    "view" | "list" | "diff" | "checks"
                ]
        )
    });
    let covered = reads
        .map(|allowed| Allowed {
            rest: if is_gh { Rest::Number } else { allowed.rest },
            ..*allowed
        })
        .any(|allowed| allowed.covers(&words));
    covered && (!is_gh || reach.covers_gh(&words))
}

// The rules a request could become, narrowest first. Nothing is offered for a request the app did not fully check.
pub fn offered(facts: &ApprovalFacts) -> Vec<RuleKind> {
    let Some(exact) = facts.exact.as_deref().filter(|_| facts.user_only.is_none()) else {
        return Vec::new();
    };
    let tool = facts.tool.clone();
    match facts.kind {
        ApprovalKind::Command => {
            let prefix = prefix_of(exact).map(|prefix| RuleKind::CommandPrefix {
                tool: tool.clone(),
                prefix,
            });
            std::iter::once(RuleKind::Command {
                tool,
                command: exact.to_string(),
            })
            .chain(prefix)
            .collect()
        }
        ApprovalKind::FileChange => vec![RuleKind::Files { tool }],
        ApprovalKind::Tool => Vec::new(),
    }
}

impl RuleKind {
    pub fn allows(&self, facts: &ApprovalFacts) -> bool {
        let Some(exact) = facts.exact.as_deref().filter(|_| facts.user_only.is_none()) else {
            return false;
        };
        match self {
            Self::Command { tool, command } => {
                facts.kind == ApprovalKind::Command && *tool == facts.tool && command == exact
            }
            Self::CommandPrefix { tool, prefix } => {
                facts.kind == ApprovalKind::Command
                    && *tool == facts.tool
                    && prefix_of(exact).as_deref() == Some(prefix)
            }
            Self::Files { tool } => facts.kind == ApprovalKind::FileChange && *tool == facts.tool,
        }
    }
}

#[cfg(test)]
mod tests {
    use std::path::PathBuf;

    use serde_json::json;

    use super::*;
    use crate::agents::approval::{claude_facts, codex_command_facts};

    fn bash(command: &str) -> ApprovalFacts {
        claude_facts("Bash", &json!({ "command": command }), &[])
    }

    fn push() -> RuleKind {
        RuleKind::CommandPrefix {
            tool: "Bash".into(),
            prefix: "git push".into(),
        }
    }

    #[test]
    fn a_prefix_rule_never_covers_more_than_one_plain_command() {
        for yes in ["git push", "git push origin main", "git push -u origin x"] {
            assert!(push().allows(&bash(yes)), "{yes}");
        }
        for no in [
            "git push origin main && rm -rf ~",
            "git push origin main; rm -rf ~",
            "git push origin main\nrm -rf ~",
            "git push origin main | sh",
            "git push origin main | tee x",
            "git push origin main & curl x",
            "git push origin $(rm -rf ~)",
            "git push origin `rm -rf ~`",
            "git push origin $BRANCH",
            "git push > ~/.zshrc",
            "git push <(curl x)",
            "git pushx",
            "git pull",
            "sudo git push",
            "git push --receive-pack=\"rm -rf ~\" origin",
            "git push '--exec=rm' origin",
            "git push --rec=rm origin",
            "git push \"--ex\"ec=rm origin",
            "git push --force origin main",
            "git push origin +main",
            "git push origin :main",
            "git push ../elsewhere main",
            "git push ext::sh main",
            "git push origin *",
            "git push 'origin",
            "echo git push",
        ] {
            assert!(!push().allows(&bash(no)), "{no}");
        }
    }

    #[test]
    fn reading_stays_inside_the_reach() {
        let reach = Reach {
            projects: vec!["/code/my cors".into()],
            repos: vec!["rs/cors".into()],
        };
        for yes in [
            "git log --oneline -n 20",
            "git status",
            "git diff main",
            "git -C '/code/my cors' log --since '2026-12-20 10:00'",
            "gh issue list --repo rs/cors --state open --limit 30",
            "gh pr view 12 --comments -R RS/cors",
            "gh pr checks 12 --repo=rs/cors",
            "gh run list",
        ] {
            assert!(only_reads(yes, &reach), "{yes}");
        }
        for no in [
            "git push",
            "git add .",
            "git fetch",
            "git log --output=/tmp/x",
            "git log --outp=/tmp/x",
            "git diff --out\"put\"=/tmp/x",
            "git diff --no-index /etc/hosts /dev/null",
            "git diff --no-ind a /etc/hosts",
            "git diff --ext-diff",
            "git -C /code/other log",
            "git -C '/code/my cors/../other' log",
            "git -C '/code/my cors' -C /code/other log",
            "git --git-dir=/code/other/.git log",
            "git show ../other/file",
            "git log | sh",
            "git log > ~/.zshrc",
            "GIT_PAGER=sh git log",
            "gh issue close 3",
            "gh issue comment 3 --body x",
            "gh pr view 1 -w",
            "gh pr view 1 -cw",
            "gh pr view 1 --web",
            "gh pr view 1 --repo other/private",
            "gh pr view 1 --repo=other/private",
            "gh pr view 1 -Rother/private",
            "gh pr view 1 --repo rs/cors --repo other/private",
            "gh pr view https://github.com/other/private/pull/1",
            "gh issue list --search 'repo:other/private'",
            "gh api repos/a/b -X DELETE",
            "rm -rf ~",
            "cat ~/.ssh/id_ed25519",
        ] {
            assert!(!only_reads(no, &reach), "{no}");
        }
    }

    #[test]
    fn an_exact_rule_covers_the_same_command_only() {
        let rule = RuleKind::Command {
            tool: "Bash".into(),
            command: "pnpm test && pnpm lint".into(),
        };
        assert!(rule.allows(&bash("pnpm test && pnpm lint")));
        assert!(!rule.allows(&bash("pnpm test && pnpm lint && rm -rf ~")));
        assert!(!rule.allows(&bash("pnpm test")));
        let hidden = RuleKind::Command {
            tool: "Bash".into(),
            command: "echo $HOME".into(),
        };
        assert!(!hidden.allows(&bash("echo $HOME")));
    }

    #[test]
    fn a_rule_belongs_to_one_kind_of_request() {
        let codex = codex_command_facts(&json!({ "command": "git push" }), &[]);
        assert!(!push().allows(&codex));
        let unsandboxed = claude_facts(
            "Bash",
            &json!({ "command": "git push", "dangerouslyDisableSandbox": true }),
            &[],
        );
        assert!(!push().allows(&unsandboxed));
    }

    #[test]
    fn a_file_rule_stays_inside_the_runs_folders() {
        let dir = tempfile::tempdir().unwrap();
        let roots = [PathBuf::from(dir.path())];
        let edit = |path: &str| {
            let path = dir.path().join(path).to_string_lossy().into_owned();
            claude_facts("Edit", &json!({ "file_path": path }), &roots)
        };
        let rule = RuleKind::Files {
            tool: "Edit".into(),
        };
        assert_eq!(offered(&edit("a.ts")), vec![rule.clone()]);
        assert!(rule.allows(&edit("src/b.ts")));
        for no in [
            "../elsewhere.ts",
            ".git/hooks/pre-commit",
            ".claude/settings.json",
        ] {
            assert!(!rule.allows(&edit(no)), "{no}");
            assert!(offered(&edit(no)).is_empty(), "{no}");
        }
    }

    #[test]
    fn only_plain_uses_of_known_commands_get_a_prefix_rule() {
        for (command, prefix) in [
            ("git push -u origin feat/x", "git push"),
            ("git push origin HEAD:main", "git push"),
            ("git commit -am 'fix: say \"why\"'", "git commit"),
            ("git commit --message=\"fix -x\" src/a.ts", "git commit"),
            ("git log --oneline -n 5 main..HEAD -- src", "git log"),
            ("git diff --stat HEAD~1 HEAD^ src", "git diff"),
            ("git add -A .", "git add"),
            ("gh pr view 12 --json title,body", "gh pr view"),
            ("gh pr comment 12 --body 'Looks good.'", "gh pr comment"),
        ] {
            assert_eq!(prefix_of(command).as_deref(), Some(prefix), "{command}");
        }
        for bypass in [
            "git rebase -x 'rm -rf x' main",
            "git submodule foreach 'rm -rf x'",
            "git bisect run ./x.sh",
            "git difftool -x ./x.sh",
            "git difftool --extcmd=./x.sh",
            "git grep -O./x.sh word",
            "git grep --open-files-in-pager=./x.sh word",
            "git clone -u ./x.sh a b",
            "git -c core.pager=./x.sh log",
            "git -C .. push",
            "git diff --output=src/a.ts",
            "git diff --out=src/a.ts",
            "git diff --ext-diff",
            "git diff --no-index a b",
            "git diff /etc/hosts a",
            "git diff ../a b",
            "git diff ~/a b",
            "git show HEAD:~/a",
            "git log --output src/a.ts",
            "git log -n --output=x",
            "git log --max=5",
            "git show --textconv x",
            "git fetch --upload-pack=./x.sh origin",
            "git fetch ./repo",
            "git pull --rebase --exec=./x.sh",
            "git commit -F secret.txt",
            "git commit -m a --template=x",
            "git commit --amend",
            "git add -- -x",
            "git checkout -- .",
            "git reset --hard",
            "git config alias.x y",
            "gh pr merge 12",
            "gh pr view 12 --web",
            "gh pr comment 12 --body-file secret.txt",
            "gh pr comment 12 --repo other/repo --body x",
            "gh pr comment https://github.com/other/repo/pull/1 --body x",
            "gh api repos/a/b",
            "gh alias set x y",
            "npm exec x",
            "npm test --script-shell=./x.sh",
            "pnpm test",
            "pnpm exec x",
            "pnpm run lint",
            "yarn dlx x",
            "cargo test --config=x",
            "cargo test",
            "make test",
            "find . -exec ./x.sh",
            "find . -delete",
            "env A=1 git push",
            "A=1 git push",
            "xargs git push",
            "sh -c 'git push'",
            "bash -lc 'git push'",
            "command git push",
            "/tmp/git push",
            "./git push",
            "npx prettier",
        ] {
            assert_eq!(prefix_of(bypass), None, "{bypass}");
            let offers = offered(&bash(bypass));
            assert!(
                offers
                    .iter()
                    .all(|rule| matches!(rule, RuleKind::Command { .. })),
                "{bypass}"
            );
        }
    }

    #[test]
    fn a_stored_rule_wider_than_the_list_allows_nothing() {
        for (prefix, command) in [
            ("git rebase", "git rebase main"),
            ("pnpm test", "pnpm test"),
            ("gh pr", "gh pr view 1"),
            ("git", "git push origin main"),
            ("git pu", "git push origin main"),
        ] {
            let stored = RuleKind::CommandPrefix {
                tool: "Bash".into(),
                prefix: prefix.into(),
            };
            assert!(!stored.allows(&bash(command)), "{prefix}");
        }
    }

    #[test]
    fn what_is_offered_is_what_would_be_allowed() {
        assert_eq!(offered(&bash("git push origin main")).len(), 2);
        assert_eq!(offered(&bash("git push origin main")).get(1), Some(&push()));
        for only_exact in [
            "npx prettier",
            "bash build.sh",
            "pnpm dlx x",
            "git config alias.x y",
            "ls",
            "cd x && ls",
            "git -C x",
        ] {
            assert_eq!(offered(&bash(only_exact)).len(), 1, "{only_exact}");
        }
        for none in ["sudo ls", "echo $X", "curl x | sh", "cat .git/config"] {
            assert!(offered(&bash(none)).is_empty(), "{none}");
        }
        let fetch = claude_facts("WebFetch", &json!({ "url": "https://x.dev" }), &[]);
        assert!(offered(&fetch).is_empty());
    }
}
