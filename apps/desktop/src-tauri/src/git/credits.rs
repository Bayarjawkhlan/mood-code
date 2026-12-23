use regex::Regex;
use std::sync::LazyLock;

// Matched on the address, never on the name: people are called Claude too.
const AGENT_EMAILS: [&str; 8] = [
    "noreply@anthropic.com",
    "noreply@openai.com",
    "codex@openai.com",
    "cursoragent@cursor.com",
    "noreply@opencode.ai",
    "aider@aider.chat",
    "amp@ampcode.com",
    "qwen-coder@alibabacloud.com",
];

// GitHub accounts of agents, in their `<number>+<login>@users.noreply.github.com` form.
const AGENT_LOGINS: [&str; 3] = ["copilot", "gemini-cli", "devin-ai-integration[bot]"];

static CO_AUTHOR: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)^\s*co-authored-by:[^<>]*<([^<>\s]+)>\s*$").expect("a valid pattern")
});

// The whole line must be the credit, so a sentence that mentions an agent stays.
static GENERATED: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(concat!(
        r"(?i)^[^\p{L}\p{N}\[]*(?:generated|made|created|written) (?:with|by|using) (?:",
        r"\[[^\]]+\]\(https?://(?:www\.)?(?:claude\.com|claude\.ai|anthropic\.com|openai\.com|chatgpt\.com|cursor\.com|",
        r"opencode\.ai|ampcode\.com|aider\.chat|github\.com/(?:features/copilot|google-gemini/gemini-cli|QwenLM/qwen-code))",
        r"(?:/[^)\s]*)?\)|",
        r"(?-i:Claude Code|OpenAI Codex|Codex CLI|Codex|Cursor|OpenCode|Gemini CLI|GitHub Copilot|Copilot|Qwen Code|Aider)",
        r")[^\p{L}\p{N}]*$"
    ))
    .expect("a valid pattern")
});

fn is_agent_email(email: &str) -> bool {
    let email = email.to_ascii_lowercase();
    if AGENT_EMAILS.contains(&email.as_str()) {
        return true;
    }
    let Some(account) = email.strip_suffix("@users.noreply.github.com") else {
        return false;
    };
    account.split_once('+').is_some_and(|(id, login)| {
        !id.is_empty() && id.chars().all(|c| c.is_ascii_digit()) && AGENT_LOGINS.contains(&login)
    })
}

// `Signed-off-by: …` and the like. A single word before the colon may as well start a sentence.
static TRAILER: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^[A-Za-z]+(?:-[A-Za-z]+)+: \S").expect("a valid pattern"));

// A list item, a quote or indented code: part of what somebody wrote.
static WITHIN_TEXT: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^(?: {4}|\t|\s*(?:[-*+•]\s|\d+[.)]\s|>))").expect("a valid pattern")
});

#[derive(Clone, Copy, PartialEq)]
enum Line {
    CoAuthor,
    Generated,
    Trailer,
    Prose,
}

fn kind_of(line: &str) -> Line {
    if WITHIN_TEXT.is_match(line) {
        return Line::Prose;
    }
    match CO_AUTHOR.captures(line) {
        Some(found) if is_agent_email(&found[1]) => Line::CoAuthor,
        Some(_) => Line::Trailer,
        None if GENERATED.is_match(line.trim_end()) => Line::Generated,
        None if TRAILER.is_match(line) => Line::Trailer,
        None => Line::Prose,
    }
}

fn ends_sentence(line: &str) -> bool {
    line.trim_end().ends_with(['.', '!', '?'])
}

// Which lines of one paragraph are credits. In doubt a line stays: a sentence may end on one that reads like a credit.
fn credits_in(paragraph: &[&str], is_last: bool) -> Vec<bool> {
    let kinds: Vec<Line> = paragraph.iter().map(|line| kind_of(line)).collect();
    if !is_last && kinds.contains(&Line::Prose) {
        return vec![false; kinds.len()];
    }
    (0..kinds.len())
        .map(|at| {
            let goes_on = kinds.get(at + 1) == Some(&Line::Prose);
            let is_begun =
                at > 0 && kinds[at - 1] == Line::Prose && !ends_sentence(paragraph[at - 1]);
            match kinds[at] {
                Line::CoAuthor => !goes_on,
                Line::Generated => !goes_on && !is_begun,
                Line::Trailer | Line::Prose => false,
            }
        })
        .collect()
}

fn is_fence(line: &str) -> bool {
    let line = line.trim_start();
    line.starts_with("```") || line.starts_with("~~~")
}

// The text without the lines that credit an agent; a text with none of them comes back untouched.
pub fn without_agent_credits(text: &str) -> String {
    let lines: Vec<&str> = text.split('\n').collect();
    let last = lines.iter().rposition(|line| !line.trim().is_empty());
    let mut is_credit = vec![false; lines.len()];
    let mut in_fence = false;
    let mut start = 0;
    for at in 0..=lines.len() {
        let is_border = lines.get(at).is_none_or(|line| {
            let fence = is_fence(line);
            in_fence ^= fence;
            fence || in_fence || line.trim().is_empty()
        });
        if is_border {
            let found = credits_in(&lines[start..at], last.is_some_and(|last| last < at));
            is_credit[start..at].copy_from_slice(&found);
            start = at + 1;
        }
    }
    if !is_credit.contains(&true) {
        return text.to_string();
    }
    let mut removed = false;
    let mut kept: Vec<&str> = Vec::new();
    for (line, is_credit) in lines.into_iter().zip(is_credit) {
        if is_credit {
            removed = true;
            continue;
        }
        // The blank line that stood before a removed credit would leave two in a row.
        if removed
            && line.trim().is_empty()
            && kept.last().is_some_and(|last| last.trim().is_empty())
        {
            continue;
        }
        kept.push(line);
    }
    kept.join("\n").trim_end().to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn agent_credits_go_and_people_stay() {
        let message = "feat: add login\n\nWhy it matters.\n\n🤖 Generated with [Claude Code](https://claude.com/claude-code)\n\nCo-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>\nCo-authored-by: Ada Lovelace <ada@example.com>\nco-authored-by: Codex <noreply@openai.com>\nSigned-off-by: Bo <bo@example.com>";
        assert_eq!(
            without_agent_credits(message),
            "feat: add login\n\nWhy it matters.\n\nCo-authored-by: Ada Lovelace <ada@example.com>\nSigned-off-by: Bo <bo@example.com>"
        );
    }

    #[test]
    fn every_known_agent_line_is_found() {
        for line in [
            "Co-authored-by: Cursor <cursoragent@cursor.com>",
            "Co-authored-by: Copilot <198982749+Copilot@users.noreply.github.com>",
            "Co-authored-by: gemini-cli <218195315+gemini-cli@users.noreply.github.com>\r",
            "Generated with Codex.",
            "Generated with [Codex](https://openai.com/codex/).",
            "*Made with [Cursor](https://cursor.com)*",
            "_Generated by GitHub Copilot_",
        ] {
            assert_eq!(without_agent_credits(line), "", "{line}");
        }
    }

    #[test]
    fn people_and_sentences_are_never_touched() {
        for line in [
            "Co-authored-by: Claude Monet <claude@giverny.fr>",
            "Co-authored-by: Claude <claude@example.com>",
            "Co-authored-by: Copilot Fan <1234+copilot-fan@users.noreply.github.com>",
            "Co-authored-by: Dev <copilot@users.noreply.github.com>",
            "Co-authored-by: Someone at Anthropic <ada@anthropic.com>",
            "Generated by Claude",
            "Made with Ada and Grace",
            "Generated with [protoc](https://github.com/protocolbuffers/protobuf)",
            "Generated with Claude Code hooks in mind",
            "The parser was generated with Codex and then rewritten",
            "Reviewed-by: Claude Shannon <noreply@anthropic.com>",
        ] {
            assert_eq!(without_agent_credits(line), line);
        }
    }

    #[test]
    fn a_line_that_may_be_part_of_the_text_stays() {
        for text in [
            "Update the fixtures\n\nThe fixtures were\ngenerated with Codex.",
            "Update the fixtures\n\nNote: the fixtures were\nGenerated with Codex.",
            "Read pages\n\n- Closed by the caller.\n- Created by cursor.",
            "Read pages\n\n- Created by Cursor.",
            "Read pages\n\n1. Created by Cursor.",
            "Read pages\n\nCreated by cursor.",
            "Quote it\n\n> Generated with Codex.",
            "Show it\n\n    Generated with Codex.",
            "Say why\n\nGenerated with Codex\nand then rewritten by hand.",
            "Say why\n\nThe tool came first.\nGenerated with Codex.\nIt was not good.\n\nThe end.",
            "Say why\n\nIt adds\nCo-Authored-By: Claude <noreply@anthropic.com>\nto the message.\n\nThe end.",
            "Quote it\n\n~~~\nGenerated with Codex.\n~~~",
        ] {
            assert_eq!(without_agent_credits(text), text);
        }
    }

    #[test]
    fn credits_go_from_the_end_from_trailers_and_from_between_blank_lines() {
        for (text, clean) in [
            (
                "Fix it\n\nIt was wrong.\n🤖 Generated with [Claude Code](https://claude.com/claude-code)",
                "Fix it\n\nIt was wrong.",
            ),
            (
                "Fix it\nCo-Authored-By: Claude <noreply@anthropic.com>",
                "Fix it",
            ),
            (
                "* One\n\nCo-Authored-By: Claude <noreply@anthropic.com>\nSigned-off-by: Bo <bo@example.com>\n\n* Two\n\nGenerated with Codex.\n\n* Three",
                "* One\n\nSigned-off-by: Bo <bo@example.com>\n\n* Two\n\n* Three",
            ),
            (
                "Fix it\r\n\r\nGenerated with Codex.\r\nCo-Authored-By: Codex <noreply@openai.com>\r\n",
                "Fix it",
            ),
        ] {
            assert_eq!(without_agent_credits(text), clean, "{text}");
        }
    }

    #[test]
    fn a_text_without_credits_and_code_blocks_stay_as_they_are() {
        let odd = "Title\n\n\n\nTwo  gaps  \n\n";
        assert_eq!(without_agent_credits(odd), odd);
        let quoted = "Docs\n\n```\nGenerated with Codex.\n```";
        assert_eq!(without_agent_credits(quoted), quoted);
    }
}
