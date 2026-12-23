use std::collections::BTreeSet;

use serde::{Deserialize, Serialize};

use super::starter::{self, StarterTrigger};
use super::store::{MEMORY, SKILLS_DIR, is_memory_name};
use crate::error::{AppError, AppResult};
use crate::skills::scan::read_meta;

// The context block's budget: what a review shows is all the agent gets.
pub const SOUL_MAX_CHARS: usize = 24_000;
const SKILLS_MAX: usize = 30;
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

pub fn skill_description(text: &str) -> Option<String> {
    let (meta, _) = read_meta(text);
    meta.description
        .map(|text| text.split_whitespace().collect::<Vec<_>>().join(" "))
        .filter(|text| !text.is_empty())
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
    if skill_description(&skill.text).is_none() {
        return Err(AppError::msg(format!(
            "The skill {name} needs a description between the --- lines at its top; the bot picks a skill by it"
        )));
    }
    Ok(())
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
