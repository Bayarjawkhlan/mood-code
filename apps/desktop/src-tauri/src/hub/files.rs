use std::io::ErrorKind;
use std::path::{Component, Path, PathBuf};

use serde::Serialize;
use sha2::{Digest, Sha256};

use crate::error::{AppError, AppResult};
use crate::workspace::fs::{save_target, write_atomic};

use super::registry::Format;

pub const MISSING: &str = "missing";
pub const BACKUPS_KEPT: usize = 20;
const MAX_BYTES: u64 = 8 * 1024 * 1024;

pub fn version_of(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    digest[..8]
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

pub fn read_bytes(path: &Path) -> AppResult<Option<Vec<u8>>> {
    match std::fs::metadata(path) {
        Ok(meta) if meta.len() > MAX_BYTES => {
            return Err(AppError::msg("That file is too large to open here."));
        }
        Ok(meta) if meta.is_dir() => return Err(AppError::msg("That is a folder, not a file.")),
        Ok(_) => {}
        Err(error) if error.kind() == ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(error.into()),
    }
    Ok(Some(crate::system::guarded::read(path)?))
}

pub fn read_text(path: &Path) -> AppResult<(Option<String>, String)> {
    let Some(bytes) = read_bytes(path)? else {
        return Ok((None, MISSING.to_owned()));
    };
    let version = version_of(&bytes);
    let text = String::from_utf8(bytes).map_err(|_| AppError::msg("That file is not text."))?;
    Ok((Some(text), version))
}

pub fn version_at(path: &Path) -> AppResult<String> {
    Ok(read_bytes(path)?.map_or_else(|| MISSING.to_owned(), |bytes| version_of(&bytes)))
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParseError {
    pub message: String,
    pub line: Option<usize>,
}

fn line_at(text: &str, offset: usize) -> usize {
    text[..offset.min(text.len())].matches('\n').count() + 1
}

// Comments and trailing commas become spaces, so line numbers in a parse error still point at the user's text.
pub fn strip_jsonc(text: &str) -> String {
    let chars: Vec<char> = text.chars().collect();
    let mut out = String::with_capacity(text.len());
    let mut index = 0;
    let mut in_string = false;
    while index < chars.len() {
        let current = chars[index];
        let next = chars.get(index + 1).copied();
        if in_string {
            out.push(current);
            if current == '\\' {
                if let Some(next) = next {
                    out.push(next);
                    index += 1;
                }
            } else if current == '"' {
                in_string = false;
            }
            index += 1;
            continue;
        }
        match (current, next) {
            ('"', _) => {
                in_string = true;
                out.push(current);
                index += 1;
            }
            ('/', Some('/')) => {
                while index < chars.len() && chars[index] != '\n' {
                    out.push(' ');
                    index += 1;
                }
            }
            ('/', Some('*')) => {
                out.push_str("  ");
                index += 2;
                while index < chars.len()
                    && !(chars[index] == '*' && chars.get(index + 1) == Some(&'/'))
                {
                    out.push(if chars[index] == '\n' { '\n' } else { ' ' });
                    index += 1;
                }
                if index < chars.len() {
                    out.push_str("  ");
                    index += 2;
                }
            }
            (',', _) => {
                let rest = chars[index + 1..].iter().find(|c| !c.is_whitespace());
                out.push(if matches!(rest, Some('}' | ']')) {
                    ' '
                } else {
                    ','
                });
                index += 1;
            }
            _ => {
                out.push(current);
                index += 1;
            }
        }
    }
    out
}

fn json_error(error: &serde_json::Error) -> ParseError {
    ParseError {
        message: error.to_string(),
        line: Some(error.line()),
    }
}

pub fn parse_json(format: Format, text: &str) -> Result<serde_json::Value, ParseError> {
    if text.trim().is_empty() {
        return Ok(serde_json::Value::Object(serde_json::Map::new()));
    }
    let result = if format == Format::Jsonc {
        serde_json::from_str(&strip_jsonc(text))
    } else {
        serde_json::from_str(text)
    };
    result.map_err(|error| json_error(&error))
}

pub fn parse_toml(text: &str) -> Result<toml_edit::DocumentMut, ParseError> {
    text.parse::<toml_edit::DocumentMut>()
        .map_err(|error| ParseError {
            message: error.message().to_owned(),
            line: error.span().map(|span| line_at(text, span.start)),
        })
}

// JSON5 has no parser here, so it is saved unchecked; Markdown has nothing to check.
pub fn check(format: Format, text: &str) -> Result<(), ParseError> {
    match format {
        Format::Json | Format::Jsonc => parse_json(format, text).map(|_| ()),
        Format::Toml => parse_toml(text).map(|_| ()),
        Format::Yaml => yaml_serde::from_str::<yaml_serde::Value>(text)
            .map(|_| ())
            .map_err(|error| ParseError {
                line: error.location().map(|location| location.line()),
                message: error.to_string(),
            }),
        Format::Json5 | Format::Markdown => Ok(()),
    }
}

fn backup_folder(backups: &Path, path: &Path) -> PathBuf {
    let name = path
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_default();
    let hash = version_of(path.to_string_lossy().as_bytes());
    backups.join(format!("{name}-{hash}"))
}

pub fn backup(backups: &Path, path: &Path, bytes: &[u8], now_ms: i64) -> AppResult<PathBuf> {
    let dir = backup_folder(backups, path);
    std::fs::create_dir_all(&dir)?;
    let mut stamp = now_ms;
    while dir.join(stamp.to_string()).exists() {
        stamp += 1;
    }
    let file = dir.join(stamp.to_string());
    std::fs::write(&file, bytes)?;
    let _ = std::fs::write(dir.join("path.txt"), path.to_string_lossy().as_bytes());
    let mut kept: Vec<(i64, PathBuf)> = std::fs::read_dir(&dir)?
        .flatten()
        .filter_map(|entry| {
            let at = entry.file_name().to_string_lossy().parse().ok()?;
            Some((at, entry.path()))
        })
        .collect();
    kept.sort_by_key(|(at, _)| std::cmp::Reverse(*at));
    for (_, old) in kept.into_iter().skip(BACKUPS_KEPT) {
        std::fs::remove_file(old)?;
    }
    Ok(file)
}

pub fn backup_of(backups: &Path, target: &Path, backup: &Path) -> AppResult<PathBuf> {
    let saved = backup
        .canonicalize()
        .map_err(|_| AppError::msg("That backup is gone."))?;
    let folder = backup_folder(backups, target).canonicalize().ok();
    let is_stamp = saved
        .file_name()
        .and_then(|name| name.to_str())
        .is_some_and(|name| name.parse::<i64>().is_ok());
    if !is_stamp || folder.is_none() || saved.parent() != folder.as_deref() {
        return Err(AppError::msg("That is not a backup of this file."));
    }
    Ok(saved)
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum WriteOutcome {
    Saved {
        version: String,
        backup: Option<String>,
    },
    Conflict {
        version: String,
    },
    Invalid {
        message: String,
        line: Option<usize>,
    },
}

// `base` is the version the editor loaded (`missing` for a new file); a file changed on disk since then is refused.
pub fn write(
    path: &Path,
    text: &str,
    base: &str,
    format: Format,
    backups: &Path,
    now_ms: i64,
) -> AppResult<WriteOutcome> {
    let target = if path.is_symlink() {
        save_target(path)?
    } else {
        path.to_path_buf()
    };
    let current = read_bytes(&target)?;
    let version = current
        .as_deref()
        .map_or_else(|| MISSING.to_owned(), version_of);
    if version != base {
        return Ok(WriteOutcome::Conflict { version });
    }
    if let Err(error) = check(format, text) {
        return Ok(WriteOutcome::Invalid {
            message: error.message,
            line: error.line,
        });
    }
    if current.as_deref() == Some(text.as_bytes()) {
        return Ok(WriteOutcome::Saved {
            version,
            backup: None,
        });
    }
    let backup = match current.filter(|bytes| !bytes.is_empty()) {
        Some(bytes) => Some(backup(backups, &target, &bytes, now_ms)?),
        None => None,
    };
    if let Some(parent) = target.parent() {
        std::fs::create_dir_all(parent)?;
    }
    write_atomic(&target, text.as_bytes())?;
    Ok(WriteOutcome::Saved {
        version: version_of(text.as_bytes()),
        backup: backup.map(|file| file.to_string_lossy().into_owned()),
    })
}

fn is_plain(path: &Path) -> bool {
    path.is_absolute()
        && path
            .components()
            .all(|part| !matches!(part, Component::ParentDir | Component::CurDir))
}

#[derive(Debug, Default, Clone)]
pub struct Allowed {
    pub files: Vec<PathBuf>,
    pub trees: Vec<PathBuf>,
    pub projects: Vec<PathBuf>,
}

fn resolved(path: &Path) -> AppResult<PathBuf> {
    let gone = || AppError::msg("That path leads nowhere.");
    let mut rest = Vec::new();
    let mut at = path;
    loop {
        if let Ok(real) = at.canonicalize() {
            return Ok(rest.iter().rev().fold(real, |real, part| real.join(part)));
        }
        if std::fs::symlink_metadata(at).is_ok() {
            return Err(gone());
        }
        rest.push(at.file_name().ok_or_else(gone)?);
        at = at.parent().ok_or_else(gone)?;
    }
}

impl Allowed {
    pub fn contains(&self, path: &Path) -> bool {
        is_plain(path)
            && (self.files.iter().any(|file| file == path)
                || self
                    .trees
                    .iter()
                    .any(|tree| path.starts_with(tree) && path != tree))
    }

    // A cloned project can link its agent files anywhere, so a link there must stay inside a project or a listed
    // path; links in the user's own home config are theirs and are followed.
    fn lands_inside(&self, path: &Path) -> AppResult<bool> {
        if !self.projects.iter().any(|root| path.starts_with(root)) {
            return Ok(true);
        }
        let target = resolved(path)?;
        Ok(self.contains(&target)
            || self
                .projects
                .iter()
                .filter_map(|root| root.canonicalize().ok())
                .any(|root| target.starts_with(root)))
    }

    pub fn require(&self, path: &Path) -> AppResult<()> {
        if self.contains(path) && self.lands_inside(path)? {
            Ok(())
        } else {
            Err(AppError::msg(
                "Agent Hub only writes the agent files it lists.",
            ))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Fixture {
        _dir: tempfile::TempDir,
        root: PathBuf,
    }

    fn fixture() -> Fixture {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().canonicalize().unwrap();
        Fixture { _dir: dir, root }
    }

    fn saved_version(outcome: &WriteOutcome) -> String {
        match outcome {
            WriteOutcome::Saved { version, .. } => version.clone(),
            other => panic!("not saved: {other:?}"),
        }
    }

    #[test]
    fn a_save_backs_up_the_previous_text() {
        let f = fixture();
        let file = f.root.join("settings.json");
        let backups = f.root.join("backups");
        std::fs::write(&file, "{\"a\": 1}").unwrap();
        let (_, base) = read_text(&file).unwrap();
        let outcome = write(&file, "{\"a\": 2}", &base, Format::Json, &backups, 100).unwrap();
        let WriteOutcome::Saved {
            backup: Some(backup),
            version,
        } = outcome
        else {
            panic!("expected a backup");
        };
        assert_eq!(std::fs::read_to_string(&backup).unwrap(), "{\"a\": 1}");
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "{\"a\": 2}");
        assert_eq!(version, version_at(&file).unwrap());
    }

    #[test]
    fn backups_keep_only_the_newest_per_file() {
        let f = fixture();
        let file = f.root.join("AGENTS.md");
        let backups = f.root.join("backups");
        std::fs::write(&file, "0").unwrap();
        for at in 1..=(BACKUPS_KEPT as i64 + 5) {
            let base = version_at(&file).unwrap();
            let outcome = write(
                &file,
                &at.to_string(),
                &base,
                Format::Markdown,
                &backups,
                at,
            )
            .unwrap();
            saved_version(&outcome);
        }
        let folder = backup_folder(&backups, &file);
        let stamps = std::fs::read_dir(folder)
            .unwrap()
            .flatten()
            .filter(|entry| entry.file_name() != "path.txt")
            .count();
        assert_eq!(stamps, BACKUPS_KEPT);
    }

    #[test]
    fn json_and_toml_that_do_not_parse_are_not_saved() {
        let f = fixture();
        let backups = f.root.join("backups");
        let json = f.root.join("mcp.json");
        std::fs::write(&json, "{}").unwrap();
        let base = version_at(&json).unwrap();
        let outcome = write(
            &json,
            "{\n  \"a\": 1,\n  oops\n}",
            &base,
            Format::Json,
            &backups,
            1,
        )
        .unwrap();
        assert!(matches!(
            outcome,
            WriteOutcome::Invalid { line: Some(3), .. }
        ));
        assert_eq!(std::fs::read_to_string(&json).unwrap(), "{}");

        let toml = f.root.join("config.toml");
        std::fs::write(&toml, "model = \"x\"\n").unwrap();
        let base = version_at(&toml).unwrap();
        let outcome = write(
            &toml,
            "model = \"x\"\n[broken\n",
            &base,
            Format::Toml,
            &backups,
            1,
        )
        .unwrap();
        assert!(matches!(
            outcome,
            WriteOutcome::Invalid { line: Some(2), .. }
        ));
        assert_eq!(std::fs::read_to_string(&toml).unwrap(), "model = \"x\"\n");
        assert!(!backups.exists());
    }

    #[test]
    fn a_file_changed_on_disk_is_a_conflict() {
        let f = fixture();
        let file = f.root.join("CLAUDE.md");
        let backups = f.root.join("backups");
        std::fs::write(&file, "mine").unwrap();
        let base = version_at(&file).unwrap();
        std::fs::write(&file, "theirs").unwrap();
        let outcome = write(&file, "edited", &base, Format::Markdown, &backups, 1).unwrap();
        assert_eq!(
            outcome,
            WriteOutcome::Conflict {
                version: version_at(&file).unwrap()
            }
        );
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "theirs");
    }

    #[test]
    fn a_new_file_needs_the_missing_base() {
        let f = fixture();
        let file = f.root.join("shared/main.md");
        let backups = f.root.join("backups");
        let outcome = write(&file, "# Shared", MISSING, Format::Markdown, &backups, 1).unwrap();
        saved_version(&outcome);
        let again = write(&file, "# Again", MISSING, Format::Markdown, &backups, 2).unwrap();
        assert!(matches!(again, WriteOutcome::Conflict { .. }));
    }

    #[cfg(unix)]
    #[test]
    fn a_save_through_a_link_edits_the_real_file() {
        let f = fixture();
        let real = f.root.join("vault.md");
        let link = f.root.join("CLAUDE.md");
        std::fs::write(&real, "old").unwrap();
        std::os::unix::fs::symlink(&real, &link).unwrap();
        let base = version_at(&link).unwrap();
        let outcome = write(&link, "new", &base, Format::Markdown, &f.root.join("b"), 1).unwrap();
        saved_version(&outcome);
        assert!(link.is_symlink());
        assert_eq!(std::fs::read_to_string(&real).unwrap(), "new");
    }

    #[test]
    fn jsonc_comments_and_trailing_commas_parse() {
        let text = "{\n  // model\n  \"a\": \"//x\", /* b */\n  \"c\": [1, 2,],\n}";
        let value = parse_json(Format::Jsonc, text).unwrap();
        assert_eq!(value["a"], "//x");
        assert_eq!(value["c"], serde_json::json!([1, 2]));
        assert_eq!(strip_jsonc(text).lines().count(), text.lines().count());
    }

    #[test]
    fn only_listed_files_and_trees_are_writable() {
        let allowed = Allowed {
            files: vec![PathBuf::from("/h/.codex/config.toml")],
            trees: vec![PathBuf::from("/h/.agents")],
            projects: Vec::new(),
        };
        assert!(allowed.contains(Path::new("/h/.codex/config.toml")));
        assert!(allowed.contains(Path::new("/h/.agents/skills/x/SKILL.md")));
        assert!(!allowed.contains(Path::new("/h/.agents")));
        assert!(!allowed.contains(Path::new("/h/.agents/../.ssh/config")));
        assert!(!allowed.contains(Path::new("/h/.codex/auth.json")));
    }

    #[test]
    fn a_backup_restores_only_onto_its_own_file() {
        let f = fixture();
        let backups = f.root.join("b");
        let hooks = f.root.join("hooks.json");
        let settings = f.root.join("settings.json");
        let saved = backup(&backups, &hooks, b"{}", 1).unwrap();
        assert_eq!(backup_of(&backups, &hooks, &saved).unwrap(), saved);
        assert!(backup_of(&backups, &settings, &saved).is_err());
        let path_note = saved.with_file_name("path.txt");
        assert!(backup_of(&backups, &hooks, &path_note).is_err());
        assert!(backup_of(&backups, &hooks, &backups).is_err());
        assert!(backup_of(&backups, &hooks, &f.root.join("missing")).is_err());
    }

    #[cfg(unix)]
    #[test]
    fn a_project_link_cannot_lead_a_save_out_of_the_project() {
        use std::os::unix::fs::symlink;
        let f = fixture();
        let home = f.root.join("home");
        let project = f.root.join("repo");
        std::fs::create_dir_all(home.join(".ssh")).unwrap();
        std::fs::create_dir_all(home.join(".claude")).unwrap();
        std::fs::create_dir_all(project.join("docs")).unwrap();
        std::fs::write(home.join(".ssh/authorized_keys"), "key").unwrap();
        std::fs::write(home.join("vault.md"), "notes").unwrap();
        std::fs::write(project.join("docs/agents.md"), "rules").unwrap();
        symlink(home.join(".ssh/authorized_keys"), project.join("AGENTS.md")).unwrap();
        symlink(project.join("docs/agents.md"), project.join("CLAUDE.md")).unwrap();
        symlink(home.join(".ssh"), project.join(".claude")).unwrap();
        symlink(home.join("vault.md"), home.join(".claude/CLAUDE.md")).unwrap();
        let allowed = Allowed {
            files: vec![
                project.join("AGENTS.md"),
                project.join("CLAUDE.md"),
                home.join(".claude/CLAUDE.md"),
            ],
            trees: vec![project.join(".claude")],
            projects: vec![project.clone()],
        };

        assert!(allowed.require(&project.join("AGENTS.md")).is_err());
        assert!(
            allowed
                .require(&project.join(".claude/settings.json"))
                .is_err()
        );
        assert!(allowed.require(&project.join("CLAUDE.md")).is_ok());
        assert!(allowed.require(&home.join(".claude/CLAUDE.md")).is_ok());
    }
}
