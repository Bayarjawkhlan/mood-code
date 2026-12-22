use serde::{Deserialize, Serialize};

use crate::agents::ApprovalKind;
use crate::agents::approval::{ApprovalFacts, is_single_command};

// Run whatever their arguments say, so "commands that start with" them would allow everything.
const RUNNERS: [&str; 34] = [
    "sh",
    "bash",
    "zsh",
    "dash",
    "fish",
    "env",
    "exec",
    "eval",
    "source",
    "command",
    "builtin",
    "xargs",
    "find",
    "nohup",
    "nice",
    "time",
    "timeout",
    "watch",
    "ssh",
    "node",
    "deno",
    "bun",
    "bunx",
    "npx",
    "pnpx",
    "uvx",
    "python",
    "python3",
    "ruby",
    "perl",
    "php",
    "osascript",
    "awk",
    "docker",
];
const RUNNER_WORDS: [&str; 6] = ["exec", "dlx", "x", "eval", "config", "alias"];
// Options that make an otherwise plain command start another program.
const RUNNING_OPTIONS: [&str; 7] = [
    "--receive-pack",
    "--upload-pack",
    "--exec",
    "--config",
    "--ext-diff",
    "--open-files-in-pager",
    "--extcmd",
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

fn plain_word(word: &str) -> bool {
    word.chars()
        .next()
        .is_some_and(|c| c.is_ascii_alphanumeric())
        && word
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | ':' | '.'))
}

fn prefix_of(command: &str) -> Option<String> {
    if !is_single_command(command) {
        return None;
    }
    let mut words = command.split_whitespace();
    let (program, action) = (words.next()?, words.next()?);
    let known = plain_word(program)
        && plain_word(action)
        && !RUNNERS.contains(&program)
        && !RUNNER_WORDS.contains(&action);
    known.then(|| format!("{program} {action}"))
}

fn is_covered(command: &str, prefix: &str) -> bool {
    is_single_command(command)
        && command
            .strip_prefix(prefix)
            .is_some_and(|rest| rest.is_empty() || rest.starts_with([' ', '\t']))
        && !command
            .replace(['"', '\'', '\\'], "")
            .split_whitespace()
            .any(starts_a_program)
}

// git also takes the start of a long option, so `--rec=…` counts as `--receive-pack=…`.
fn starts_a_program(word: &str) -> bool {
    let name = word.split('=').next().unwrap_or(word);
    name.len() > 2
        && RUNNING_OPTIONS
            .iter()
            .any(|option| name.starts_with(option) || option.starts_with(name))
}

// The rules a request could become, narrowest first. Nothing is offered for a request the app did not fully check.
pub fn offered(facts: &ApprovalFacts) -> Vec<RuleKind> {
    let Some(exact) = facts.exact.as_deref().filter(|_| facts.user_only.is_none()) else {
        return Vec::new();
    };
    let tool = facts.tool.clone();
    match facts.kind {
        ApprovalKind::Command => {
            let prefix = prefix_of(exact)
                .filter(|prefix| is_covered(exact, prefix))
                .map(|prefix| RuleKind::CommandPrefix {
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
                    && is_covered(exact, prefix)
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
            "echo git push",
        ] {
            assert!(!push().allows(&bash(no)), "{no}");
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
