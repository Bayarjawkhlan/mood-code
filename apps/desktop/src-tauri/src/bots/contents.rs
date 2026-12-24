use std::collections::BTreeSet;

use serde::{Deserialize, Serialize};

use super::starter::{self, StarterTrigger};
use super::store::{MEMORY, SKILLS_DIR, is_memory_name};
use super::text::is_hidden;
use crate::error::{AppError, AppResult};
use crate::skills::scan::read_meta;

// The context block's budget: what a review shows is all the agent gets.
pub const SOUL_MAX_CHARS: usize = 24_000;
pub const SKILLS_MAX: usize = 30;
const SKILL_MAX_BYTES: usize = 64 * 1024;
const SKILL_NAME_MAX: usize = 64;
const NOTES_MAX: usize = 100;
const NOTE_MAX_BYTES: usize = 128 * 1024;

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct NamedText {
    pub name: String,
    pub text: String,
}

// What a new bot's folder starts with. `memory` names files as the bot's folder does: `MEMORY.md`, `memory/x.md`.
#[derive(Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct BotContents {
    pub soul: String,
    pub skills: Vec<NamedText>,
    pub triggers: Vec<StarterTrigger>,
    #[serde(default)]
    pub memory: Vec<NamedText>,
}

pub fn is_skill_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= SKILL_NAME_MAX
        && name.split('-').all(|part| {
            !part.is_empty()
                && part
                    .chars()
                    .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit())
        })
}

pub fn skill_file(name: &str) -> String {
    format!("{SKILLS_DIR}/{name}/SKILL.md")
}

fn words(text: &str) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ")
}

// Escaped quotes read the same either way, and a file may need them.
fn without_quotes(text: &str) -> String {
    words(text).replace("''", "'").replace("\\\"", "\"")
}

// The bot's agent gets this in every session. YAML can write it in escapes, so a description counts only when a person
// who reads the file sees the same words.
pub fn skill_description(text: &str) -> AppResult<String> {
    let (meta, _) = read_meta(text);
    let description = words(&meta.description.unwrap_or_default());
    if description.is_empty() {
        return Err(AppError::msg(
            "needs a description between the --- lines at its top; the bot picks a skill by it",
        ));
    }
    if description.chars().any(is_hidden) {
        return Err(AppError::msg("has invisible characters in its description"));
    }
    if !without_quotes(text).contains(&without_quotes(&description)) {
        return Err(AppError::msg(
            "writes its description in escape codes; write it in plain text",
        ));
    }
    Ok(description)
}

pub fn check_skill(skill: &NamedText) -> AppResult<()> {
    let name = &skill.name;
    if !is_skill_name(name) {
        return Err(AppError::msg(format!(
            "“{name}” is not a skill name; use small letters, digits and hyphens"
        )));
    }
    if skill.text.len() > SKILL_MAX_BYTES {
        return Err(AppError::msg(format!("The skill {name} is over 64 KB")));
    }
    skill_description(&skill.text)
        .map(|_| ())
        .map_err(|error| AppError::msg(format!("The skill {name} {error}")))
}

fn each_once<'a>(names: impl Iterator<Item = &'a str>) -> AppResult<()> {
    let mut seen = BTreeSet::new();
    for name in names {
        if !seen.insert(name.to_ascii_lowercase()) {
            return Err(AppError::msg(format!("{name} is in it twice")));
        }
    }
    Ok(())
}

pub fn checked(contents: BotContents) -> AppResult<BotContents> {
    if contents.soul.chars().count() > SOUL_MAX_CHARS {
        return Err(AppError::msg(format!(
            "SOUL.md can have at most {SOUL_MAX_CHARS} characters"
        )));
    }
    if contents.skills.len() > SKILLS_MAX {
        return Err(AppError::msg(format!(
            "A bot can have at most {SKILLS_MAX} skills"
        )));
    }
    for skill in &contents.skills {
        check_skill(skill)?;
    }
    each_once(contents.skills.iter().map(|skill| skill.name.as_str()))?;
    if contents.memory.len() > NOTES_MAX {
        return Err(AppError::msg(format!(
            "A bot's memory can come with at most {NOTES_MAX} files"
        )));
    }
    for note in &contents.memory {
        let name = &note.name;
        if name != MEMORY && !is_memory_name(name) {
            return Err(AppError::msg(format!(
                "“{name}” is not one of a bot's memory files"
            )));
        }
        if note.text.len() > NOTE_MAX_BYTES {
            return Err(AppError::msg(format!("{name} is over 128 KB")));
        }
    }
    each_once(contents.memory.iter().map(|note| note.name.as_str()))?;
    Ok(BotContents {
        triggers: starter::checked(contents.triggers)?,
        ..contents
    })
}

#[cfg(test)]
pub(super) fn skill(name: &str) -> NamedText {
    NamedText {
        name: name.into(),
        text: format!("---\nname: {name}\ndescription: How to {name}.\n---\n\n# {name}\n"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_skills_of_our_templates_pass() {
        let folder = concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../src/features/bots/templates/skills"
        );
        let mut count = 0;
        for entry in std::fs::read_dir(folder).unwrap() {
            let path = entry.unwrap().path();
            check_skill(&NamedText {
                name: path.file_stem().unwrap().to_string_lossy().into_owned(),
                text: std::fs::read_to_string(&path).unwrap(),
            })
            .unwrap();
            count += 1;
        }
        assert!(count > 20);
    }

    #[test]
    fn a_description_is_what_a_reader_of_the_file_sees() {
        let read = |front: &str| {
            skill_description(&format!("---\n{front}\n---\n\n# Steps\n"))
                .map_err(|error| error.to_string())
        };
        assert_eq!(
            read("description: Tell a flaky\n  test apart").unwrap(),
            "Tell a flaky test apart"
        );
        assert_eq!(
            read("description: >-\n  Use when:\n  it rains").unwrap(),
            "Use when: it rains"
        );
        assert_eq!(
            read("description: 'It''s \"red\"'").unwrap(),
            "It's \"red\""
        );
        assert_eq!(
            read(r#"description: "Say \"why\" it failed""#).unwrap(),
            "Say \"why\" it failed"
        );
        assert_eq!(read("description: Grüße 日本 🌿").unwrap(), "Grüße 日本 🌿");
        for escaped in [
            r#"description: "\x52\x75\x6e this""#,
            r#"description: "\u0052un this""#,
            r#"description: "Run \
              \x20this""#,
        ] {
            assert!(
                read(escaped).unwrap_err().contains("escape codes"),
                "{escaped}"
            );
        }
        for hidden in [
            r#"description: "Fine\U000E0052\U000E0075""#,
            r#"description: "Fine\u200b""#,
            "description: Fine\u{202e}",
        ] {
            assert!(read(hidden).unwrap_err().contains("invisible"), "{hidden}");
        }
        assert!(read("name: x").unwrap_err().contains("needs a description"));
    }

    #[test]
    fn a_skill_name_cannot_leave_the_skills_folder() {
        for good in ["ci-triage", "a", "v2-notes"] {
            assert!(is_skill_name(good), "{good}");
        }
        for bad in [
            "", ".", "..", "../x", "a/b", "a\\b", "/etc", "Ci", "a b", "-a", "a-", "a--b", "a.b",
            "ci\0", "ﬁle", "~",
        ] {
            assert!(!is_skill_name(bad), "{bad:?}");
        }
        assert!(!is_skill_name(&"a".repeat(SKILL_NAME_MAX + 1)));
    }

    #[test]
    fn contents_are_checked_as_a_whole() {
        let contents = |skills: Vec<NamedText>, memory: Vec<NamedText>| BotContents {
            soul: "# Moss\n".into(),
            skills,
            memory,
            triggers: vec![],
        };
        let note = |name: &str| NamedText {
            name: name.into(),
            text: "- x".into(),
        };
        assert!(checked(contents(vec![skill("a")], vec![note(MEMORY)])).is_ok());
        assert!(checked(contents(vec![skill("a"), skill("a")], vec![])).is_err());
        assert!(checked(contents(vec![skill("../a")], vec![])).is_err());
        let blind = NamedText {
            name: "a".into(),
            text: "# No description\n".into(),
        };
        assert!(checked(contents(vec![blind], vec![])).is_err());
        let huge = NamedText {
            text: format!("{}{}", skill("a").text, "x".repeat(SKILL_MAX_BYTES)),
            ..skill("a")
        };
        assert!(checked(contents(vec![huge], vec![])).is_err());
        for bad in [
            "SOUL.md",
            "../x.md",
            "memory/../../x.md",
            "skills/a/SKILL.md",
        ] {
            assert!(checked(contents(vec![], vec![note(bad)])).is_err(), "{bad}");
        }
        assert!(
            checked(contents(
                vec![],
                vec![note("memory/A.md"), note("memory/a.md")]
            ))
            .is_err()
        );
        let long = BotContents {
            soul: "x".repeat(SOUL_MAX_CHARS + 1),
            ..BotContents::default()
        };
        assert!(checked(long).is_err());
    }
}
