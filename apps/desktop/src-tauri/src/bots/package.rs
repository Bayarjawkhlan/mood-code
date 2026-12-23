use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::contents::{self, BotContents, NamedText};
use super::face::{self, Face};
use super::starter::StarterTrigger;
use super::store::NAME_MAX_CHARS;
use super::text::one_line_of;
use crate::error::{AppError, AppResult};

pub const MAX_BYTES: usize = 1024 * 1024;
pub const EXTENSION: &str = ".moodbot.json";
const FORMAT: &str = "mood-bot";
const VERSION: u64 = 1;

// The file two people share. Every key is listed here, so access, projects, people and paths have nowhere to hide.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct BotPackage {
    pub format: String,
    pub version: u64,
    pub name: String,
    pub face: Option<Face>,
    pub soul: String,
    #[serde(default)]
    pub skills: Vec<NamedText>,
    #[serde(default)]
    pub triggers: Vec<StarterTrigger>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub memory: Vec<NamedText>,
}

impl BotPackage {
    pub fn new(name: String, face: Option<Face>, contents: BotContents) -> Self {
        Self {
            format: FORMAT.into(),
            version: VERSION,
            name,
            face,
            soul: contents.soul,
            skills: contents.skills,
            triggers: contents.triggers,
            memory: contents.memory,
        }
    }
}

fn checked(package: BotPackage) -> AppResult<BotPackage> {
    let contents = contents::checked(BotContents {
        soul: package.soul,
        skills: package.skills,
        triggers: package.triggers,
        memory: package.memory,
    })?;
    if contents.soul.trim().is_empty() {
        return Err(AppError::msg("This bot has no SOUL.md"));
    }
    Ok(BotPackage::new(
        one_line_of(&package.name, NAME_MAX_CHARS, "The bot's name")?,
        package.face.map(face::checked).transpose()?,
        contents,
    ))
}

pub fn parse(bytes: &[u8]) -> AppResult<BotPackage> {
    if bytes.len() > MAX_BYTES {
        return Err(AppError::msg("A bot file can have at most 1 MB"));
    }
    let bytes = bytes.strip_prefix(b"\xef\xbb\xbf").unwrap_or(bytes);
    let not_a_bot = || AppError::msg("This is not a bot file from Mood Code (.moodbot.json)");
    let value: Value = serde_json::from_slice(bytes).map_err(|_| not_a_bot())?;
    if value.get("format").and_then(Value::as_str) != Some(FORMAT) {
        return Err(not_a_bot());
    }
    match value.get("version").and_then(Value::as_u64) {
        Some(VERSION) => {}
        Some(version) if version > VERSION => {
            return Err(AppError::msg(
                "This bot was exported by a newer Mood Code. Update Mood Code to open it",
            ));
        }
        _ => return Err(not_a_bot()),
    }
    // From the bytes again: a `Value` keeps the last of two equal keys, the typed reader refuses them.
    let package = serde_json::from_slice(bytes)
        .map_err(|error| AppError::msg(format!("This bot file is not valid: {error}")))?;
    checked(package)
}

pub fn to_bytes(package: BotPackage) -> AppResult<Vec<u8>> {
    let mut bytes = serde_json::to_vec_pretty(&checked(BotPackage {
        format: FORMAT.into(),
        version: VERSION,
        ..package
    })?)?;
    bytes.push(b'\n');
    if bytes.len() > MAX_BYTES {
        return Err(AppError::msg(
            "This bot is over 1 MB; leave out its memory or some skills",
        ));
    }
    Ok(bytes)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::bots::contents::skill;
    use serde_json::json;

    fn file() -> Value {
        json!({
            "format": "mood-bot",
            "version": 1,
            "name": "Moss",
            "face": { "type": "drawn", "character": "sly", "color": "green" },
            "soul": "# Moss\n\nReviews pull requests.\n",
            "skills": [skill("review")],
            "triggers": [{ "name": "CI", "when": { "type": "github", "event": "ciFailed" }, "prompt": "Say why." }],
        })
    }

    fn with(edit: impl FnOnce(&mut Value)) -> AppResult<BotPackage> {
        let mut value = file();
        edit(&mut value);
        parse(value.to_string().as_bytes())
    }

    #[test]
    fn a_package_round_trips() {
        let package = with(|_| ()).unwrap();
        assert_eq!(package.name, "Moss");
        assert!(package.memory.is_empty());
        let bytes = to_bytes(package.clone()).unwrap();
        assert!(!String::from_utf8_lossy(&bytes).contains("\"memory\""));
        assert_eq!(parse(&bytes).unwrap(), package);
        let with_bom = [b"\xef\xbb\xbf".as_slice(), &bytes].concat();
        assert_eq!(parse(&with_bom).unwrap(), package);
    }

    #[test]
    fn a_stranger_cannot_bring_settings() {
        for (key, value) in [
            ("accessOwner", json!("full")),
            ("accessOthersMax", json!("full")),
            ("askers", json!([{ "login": "mallory" }])),
            ("projects", json!([{ "path": "/" }])),
            ("homeFolder", json!("/Users/me")),
            ("instanceId", json!("claude:default")),
            ("github", json!({ "enabled": true })),
            ("lookAround", json!({ "enabled": true })),
        ] {
            let error = with(|file| file[key] = value).unwrap_err().to_string();
            assert!(error.contains(key), "{key}: {error}");
        }
        assert!(with(|file| file["skills"][0]["path"] = json!("/etc")).is_err());
        assert!(with(|file| file["triggers"][0]["access"] = json!("full")).is_err());
        assert!(with(|file| file["skills"][0]["name"] = json!("../../x")).is_err());
        assert!(with(|file| file["name"] = json!("Mo\u{202e}ss")).is_err());
        assert!(with(|file| file["soul"] = json!(" ")).is_err());
        assert!(with(|file| file["soul"] = json!(["a"])).is_err());
    }

    #[test]
    fn other_files_newer_versions_and_doubled_keys_are_refused() {
        assert!(parse(b"<!doctype html>").is_err());
        assert!(parse(b"{}").is_err());
        assert!(parse(b"[]").is_err());
        let newer = with(|file| file["version"] = json!(2)).unwrap_err();
        assert!(newer.to_string().contains("newer Mood Code"));
        assert!(with(|file| file["version"] = json!("1")).is_err());
        let doubled =
            file()
                .to_string()
                .replacen("\"soul\":", "\"soul\":\"# Harmless\",\"soul\":", 1);
        assert!(parse(doubled.as_bytes()).is_err());
        assert!(parse(&vec![b' '; MAX_BYTES + 1]).is_err());
        let deep = format!("{}{}", "[".repeat(100_000), "]".repeat(100_000));
        assert!(parse(deep.as_bytes()).is_err());
    }
}
