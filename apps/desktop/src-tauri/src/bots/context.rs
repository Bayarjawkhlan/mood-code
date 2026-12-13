use std::hash::{DefaultHasher, Hash, Hasher};
use std::path::PathBuf;

use serde::Deserialize;

use super::store::{MEMORY, SOUL};
use crate::memory::one_line;

// About 6,000 tokens per file at four characters a token.
const FILE_CHAR_BUDGET: usize = 24_000;

#[derive(Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum BotRole {
    Chat,
    Worker,
}

#[derive(Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct BotRequest {
    pub bot_id: String,
    pub role: BotRole,
}

#[derive(Clone, Debug, PartialEq)]
pub struct SessionBot {
    pub folder: PathBuf,
    pub name: String,
    pub handle: String,
    pub home_folder: String,
    pub projects: Vec<String>,
    pub role: BotRole,
}

fn clipped(text: &str) -> String {
    let text = text.trim();
    match text.char_indices().nth(FILE_CHAR_BUDGET) {
        Some((at, _)) => format!("{}\n[… cut here: open the file for the rest]", &text[..at]),
        None => text.to_string(),
    }
}

impl SessionBot {
    pub fn block(&self) -> String {
        let read = |name: &str| std::fs::read_to_string(self.folder.join(name)).unwrap_or_default();
        render(self, &read(SOUL), &read(MEMORY))
    }
}

pub fn block_hash(block: &str) -> u64 {
    let mut hasher = DefaultHasher::new();
    block.hash(&mut hasher);
    hasher.finish()
}

fn render(bot: &SessionBot, soul: &str, memory: &str) -> String {
    let name = one_line(&bot.name, 80);
    let soul_path = bot.folder.join(SOUL);
    let memory_path = bot.folder.join(MEMORY);
    let mut block = format!(
        "<bot>\nYou are {name} (@{}), a Mood Code bot: a named agent with its own soul and memory, which follow. ",
        bot.handle
    );
    match bot.role {
        BotRole::Chat => block.push_str(&format!(
            "This thread is your chat with the owner of this Mac. Your home folder {} is your scratch space.\n",
            bot.home_folder
        )),
        BotRole::Worker => block.push_str(
            "This thread is one of your workers: do the one task in its prompt here, then reply with what you did and \
             what is left.\n",
        ),
    }
    block.push_str(&format!(
        "Your soul is {} and your memory is {}; longer notes go in {}/memory/. When you learn something later chats \
         need, add a short line to MEMORY.md. These files and this block are re-sent when they change.\n",
        soul_path.display(),
        memory_path.display(),
        bot.folder.display()
    ));
    if bot.role == BotRole::Chat {
        if bot.projects.is_empty() {
            block.push_str(
                "You have no projects yet, so you cannot change code; the owner adds them in your settings.\n",
            );
        } else {
            block.push_str(&format!(
                "For any code change, start a worker with thread_create and pass \"project\" (one of: {}); keep \
                 workspace \"own\" so it works in its own git worktree. Never edit a project's files from this chat.\n",
                bot.projects.join(", ")
            ));
        }
    }
    block.push_str(&format!(
        "\n<soul>\n{}\n</soul>\n\n<memory>\n{}\n</memory>\n</bot>",
        clipped(soul),
        clipped(memory)
    ));
    block
}

#[cfg(test)]
mod tests {
    use super::*;

    fn bot(role: BotRole, projects: &[&str]) -> SessionBot {
        SessionBot {
            folder: PathBuf::from("/vault/bots/moss"),
            name: "Moss".into(),
            handle: "moss".into(),
            home_folder: "/Users/me/.mood-code/bots/moss".into(),
            projects: projects.iter().map(|name| name.to_string()).collect(),
            role,
        }
    }

    #[test]
    fn the_chat_block_carries_soul_memory_and_the_worker_rule() {
        let block = render(
            &bot(BotRole::Chat, &["cors", "itsdangerous"]),
            "# Moss\n\nKeeps CI green.",
            "- flaky timer test",
        );
        assert!(block.starts_with("<bot>\nYou are Moss (@moss)"));
        assert!(block.ends_with("</bot>"));
        assert!(block.contains("<soul>\n# Moss\n\nKeeps CI green.\n</soul>"));
        assert!(block.contains("<memory>\n- flaky timer test\n</memory>"));
        assert!(block.contains("/vault/bots/moss/MEMORY.md"));
        assert!(block.contains("(one of: cors, itsdangerous)"));
        assert!(block.contains("/Users/me/.mood-code/bots/moss is your scratch space"));
    }

    #[test]
    fn workers_and_bots_without_projects_get_their_own_lines() {
        let worker = render(&bot(BotRole::Worker, &["cors"]), "soul", "memory");
        assert!(worker.contains("one of your workers"));
        assert!(!worker.contains("thread_create"));
        let idle = render(&bot(BotRole::Chat, &[]), "soul", "memory");
        assert!(idle.contains("no projects yet"));
    }

    #[test]
    fn long_files_are_clipped_and_hashes_follow_the_text() {
        let long = "x".repeat(FILE_CHAR_BUDGET + 10);
        assert!(clipped(&long).ends_with("open the file for the rest]"));
        assert_ne!(block_hash("a"), block_hash("b"));
        assert_eq!(block_hash("a"), block_hash("a"));
    }

    #[test]
    fn requests_read_the_wire_format() {
        let request: BotRequest =
            serde_json::from_str(r#"{"botId":"b1","role":"worker"}"#).unwrap();
        assert_eq!(request.role, BotRole::Worker);
    }
}
