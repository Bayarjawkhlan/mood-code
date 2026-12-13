use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};

use rusqlite::{Connection, OptionalExtension, params};
use serde::Serialize;

use super::reader::{Session, Source};

// Bumped when the schema or what a reader extracts changes; an older index is dropped and built again.
const VERSION: i64 = 1;

const PROMPTS_LIMIT: usize = 100_000;
const REPLIES_LIMIT: usize = 200_000;

#[derive(Debug, Clone, PartialEq)]
pub struct FoundFile {
    pub source: Source,
    pub path: PathBuf,
    pub size: u64,
    pub modified: i64,
    pub config_dir: Option<String>,
}

#[derive(Serialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct FoundSession {
    pub source: Source,
    pub id: String,
    pub title: String,
    pub first_prompt: String,
    pub cwd: Option<String>,
    pub cwd_exists: bool,
    pub branch: Option<String>,
    pub model: Option<String>,
    pub turns: u32,
    pub started_at: Option<i64>,
    pub updated_at: i64,
    pub config_dir: Option<String>,
    pub can_resume: bool,
    pub snippet: Option<String>,
}

#[derive(Serialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SourceCount {
    pub source: Source,
    pub count: usize,
}

#[derive(Debug, Default, Clone, PartialEq)]
pub struct Matches {
    pub sessions: Vec<FoundSession>,
    pub counts: Vec<SourceCount>,
    pub total: usize,
}

pub struct Query<'a> {
    pub text: &'a str,
    pub source: Option<Source>,
    pub exclude: &'a HashSet<String>,
    pub limit: usize,
}

pub struct Location {
    pub path: PathBuf,
    pub config_dir: Option<String>,
}

pub struct Index {
    connection: Connection,
}

impl Index {
    pub fn open(path: &Path) -> rusqlite::Result<Self> {
        Self::init(Connection::open(path)?)
    }

    #[cfg(test)]
    pub fn in_memory() -> rusqlite::Result<Self> {
        Self::init(Connection::open_in_memory()?)
    }

    fn init(connection: Connection) -> rusqlite::Result<Self> {
        connection.pragma_update(None, "journal_mode", "WAL")?;
        let version: i64 = connection.pragma_query_value(None, "user_version", |row| row.get(0))?;
        if version != VERSION {
            connection.execute_batch(
                "DROP TABLE IF EXISTS files; DROP TABLE IF EXISTS sessions; DROP TABLE IF EXISTS sessions_fts;",
            )?;
        }
        connection.execute_batch(
            "CREATE TABLE IF NOT EXISTS files (
               path TEXT PRIMARY KEY, source TEXT NOT NULL, size INTEGER NOT NULL, modified INTEGER NOT NULL);
             CREATE TABLE IF NOT EXISTS sessions (
               rowid INTEGER PRIMARY KEY, source TEXT NOT NULL, id TEXT NOT NULL, path TEXT NOT NULL,
               config_dir TEXT, cwd TEXT, title TEXT NOT NULL, first_prompt TEXT NOT NULL, branch TEXT, model TEXT,
               turns INTEGER NOT NULL, started_at INTEGER, updated_at INTEGER NOT NULL, UNIQUE (source, id));
             CREATE INDEX IF NOT EXISTS sessions_path ON sessions (path);
             CREATE VIRTUAL TABLE IF NOT EXISTS sessions_fts USING fts5(
               title, prompts, replies, tokenize = 'unicode61 remove_diacritics 2', prefix = '2 3');",
        )?;
        connection.pragma_update(None, "user_version", VERSION)?;
        Ok(Self { connection })
    }

    pub fn known_files(&self) -> rusqlite::Result<HashMap<PathBuf, (u64, i64)>> {
        let mut statement = self
            .connection
            .prepare("SELECT path, size, modified FROM files")?;
        let rows = statement.query_map([], |row| {
            Ok((
                PathBuf::from(row.get::<_, String>(0)?),
                (
                    row.get::<_, i64>(1)?.max(0).cast_unsigned(),
                    row.get::<_, i64>(2)?,
                ),
            ))
        })?;
        rows.collect()
    }

    pub fn write(
        &mut self,
        gone: &[PathBuf],
        read: &[(FoundFile, Vec<Session>)],
    ) -> rusqlite::Result<()> {
        let transaction = self.connection.transaction()?;
        for path in gone {
            forget_file(&transaction, &path.to_string_lossy())?;
            transaction.execute(
                "DELETE FROM files WHERE path = ?1",
                [path.to_string_lossy()],
            )?;
        }
        for (file, sessions) in read {
            let path = file.path.to_string_lossy();
            forget_file(&transaction, &path)?;
            for session in sessions {
                insert_session(&transaction, file, session)?;
            }
            transaction.execute(
                "INSERT INTO files (path, source, size, modified) VALUES (?1, ?2, ?3, ?4)
                 ON CONFLICT (path) DO UPDATE SET source = ?2, size = ?3, modified = ?4",
                params![
                    path,
                    file.source.key(),
                    file.size.cast_signed(),
                    file.modified
                ],
            )?;
        }
        transaction.commit()
    }

    pub fn location(&self, source: Source, id: &str) -> rusqlite::Result<Option<Location>> {
        self.connection
            .query_row(
                "SELECT path, config_dir FROM sessions WHERE source = ?1 AND id = ?2",
                params![source.key(), id],
                |row| {
                    Ok(Location {
                        path: PathBuf::from(row.get::<_, String>(0)?),
                        config_dir: row.get(1)?,
                    })
                },
            )
            .optional()
    }

    pub fn search(&self, query: &Query) -> rusqlite::Result<Matches> {
        let expression = match_expression(query.text);
        let hits = self.hits(expression.as_deref())?;
        let mut counts: HashMap<Source, usize> = HashMap::new();
        let mut shown = Vec::new();
        let mut total = 0;
        for (rowid, source, id) in hits {
            if query.exclude.contains(&id) {
                continue;
            }
            total += 1;
            *counts.entry(source).or_default() += 1;
            if query.source.is_none_or(|wanted| wanted == source) && shown.len() < query.limit {
                shown.push(rowid);
            }
        }
        let mut sessions = self.details(&shown)?;
        if let Some(expression) = expression.as_deref() {
            let snippets = self.snippets(expression, &shown)?;
            for session in &mut sessions {
                session.1.snippet = snippets.get(&session.0).cloned();
            }
        }
        let by_row: HashMap<i64, FoundSession> = sessions.into_iter().collect();
        Ok(Matches {
            sessions: shown
                .iter()
                .filter_map(|rowid| by_row.get(rowid).cloned())
                .collect(),
            counts: Source::ALL
                .into_iter()
                .filter_map(|source| {
                    counts.get(&source).map(|count| SourceCount {
                        source,
                        count: *count,
                    })
                })
                .collect(),
            total,
        })
    }

    // Newest first: the list is a history, and a query narrows it rather than reordering it.
    fn hits(&self, expression: Option<&str>) -> rusqlite::Result<Vec<(i64, Source, String)>> {
        let map = |row: &rusqlite::Row| -> rusqlite::Result<(i64, String, String)> {
            Ok((row.get(0)?, row.get(1)?, row.get(2)?))
        };
        let rows: Vec<(i64, String, String)> = match expression {
            None => self
                .connection
                .prepare("SELECT rowid, source, id FROM sessions ORDER BY updated_at DESC, rowid DESC")?
                .query_map([], map)?
                .collect::<rusqlite::Result<_>>()?,
            Some(expression) => self
                .connection
                .prepare(
                    "SELECT s.rowid, s.source, s.id FROM sessions_fts f JOIN sessions s ON s.rowid = f.rowid
                     WHERE sessions_fts MATCH ?1 ORDER BY s.updated_at DESC, s.rowid DESC",
                )?
                .query_map([expression], map)?
                .collect::<rusqlite::Result<_>>()?,
        };
        Ok(rows
            .into_iter()
            .filter_map(|(rowid, source, id)| Some((rowid, Source::from_key(&source)?, id)))
            .collect())
    }

    fn details(&self, rowids: &[i64]) -> rusqlite::Result<Vec<(i64, FoundSession)>> {
        if rowids.is_empty() {
            return Ok(Vec::new());
        }
        let sql = format!(
            "SELECT rowid, source, id, title, first_prompt, cwd, branch, model, turns, started_at, updated_at,
               config_dir FROM sessions WHERE rowid IN ({})",
            id_list(rowids)
        );
        let mut statement = self.connection.prepare(&sql)?;
        let rows = statement.query_map([], |row| {
            let source = Source::from_key(&row.get::<_, String>(1)?).unwrap_or(Source::Claude);
            Ok((
                row.get(0)?,
                FoundSession {
                    source,
                    id: row.get(2)?,
                    title: row.get(3)?,
                    first_prompt: row.get(4)?,
                    cwd: row.get(5)?,
                    cwd_exists: false,
                    branch: row.get(6)?,
                    model: row.get(7)?,
                    turns: row.get(8)?,
                    started_at: row.get(9)?,
                    updated_at: row.get(10)?,
                    config_dir: row.get(11)?,
                    can_resume: source.can_resume(),
                    snippet: None,
                },
            ))
        })?;
        rows.collect()
    }

    fn snippets(&self, expression: &str, rowids: &[i64]) -> rusqlite::Result<HashMap<i64, String>> {
        if rowids.is_empty() {
            return Ok(HashMap::new());
        }
        let sql = format!(
            "SELECT rowid, snippet(sessions_fts, -1, char(2), char(3), '…', 16) FROM sessions_fts
             WHERE sessions_fts MATCH ?1 AND rowid IN ({})",
            id_list(rowids)
        );
        let mut statement = self.connection.prepare(&sql)?;
        let rows = statement.query_map([expression], |row| Ok((row.get(0)?, row.get(1)?)))?;
        rows.collect()
    }
}

fn id_list(rowids: &[i64]) -> String {
    rowids
        .iter()
        .map(i64::to_string)
        .collect::<Vec<_>>()
        .join(",")
}

fn forget_file(connection: &Connection, path: &str) -> rusqlite::Result<()> {
    connection.execute(
        "DELETE FROM sessions_fts WHERE rowid IN (SELECT rowid FROM sessions WHERE path = ?1)",
        [path],
    )?;
    connection.execute("DELETE FROM sessions WHERE path = ?1", [path])?;
    Ok(())
}

// The same session can sit in two config folders after a move between accounts; the copy written last wins.
fn insert_session(
    connection: &Connection,
    file: &FoundFile,
    session: &Session,
) -> rusqlite::Result<()> {
    let Some(first_prompt) = session.first_prompt() else {
        return Ok(());
    };
    let updated_at = session.updated_at.unwrap_or(file.modified);
    let existing: Option<(i64, i64)> = connection
        .query_row(
            "SELECT rowid, updated_at FROM sessions WHERE source = ?1 AND id = ?2",
            params![file.source.key(), session.id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .optional()?;
    if let Some((rowid, existing_updated)) = existing {
        if existing_updated > updated_at {
            return Ok(());
        }
        connection.execute("DELETE FROM sessions_fts WHERE rowid = ?1", [rowid])?;
        connection.execute("DELETE FROM sessions WHERE rowid = ?1", [rowid])?;
    }
    let title = session
        .title
        .as_deref()
        .map(str::trim)
        .filter(|title| !title.is_empty())
        .unwrap_or(first_prompt);
    let turns = u32::try_from(session.prompts().count()).unwrap_or(u32::MAX);
    connection.execute(
        "INSERT INTO sessions (source, id, path, config_dir, cwd, title, first_prompt, branch, model, turns,
           started_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)",
        params![
            file.source.key(),
            session.id,
            file.path.to_string_lossy(),
            file.config_dir,
            session.cwd,
            title,
            first_prompt,
            session.branch,
            session.model,
            turns,
            session.started_at,
            updated_at,
        ],
    )?;
    let rowid = connection.last_insert_rowid();
    connection.execute(
        "INSERT INTO sessions_fts (rowid, title, prompts, replies) VALUES (?1, ?2, ?3, ?4)",
        params![
            rowid,
            title,
            capped(session.prompts(), PROMPTS_LIMIT),
            capped(session.replies(), REPLIES_LIMIT)
        ],
    )?;
    Ok(())
}

fn capped<'a>(parts: impl Iterator<Item = &'a str>, limit: usize) -> String {
    let mut text = String::new();
    for part in parts {
        if text.len() + part.len() + 1 > limit {
            let room = limit.saturating_sub(text.len());
            let end = (0..=room.min(part.len()))
                .rev()
                .find(|end| part.is_char_boundary(*end))
                .unwrap_or(0);
            text.push_str(&part[..end]);
            break;
        }
        text.push_str(part);
        text.push('\n');
    }
    text
}

// Each word must match the start of a word somewhere in the session, so "rate lim" finds "rate-limiting".
pub fn match_expression(text: &str) -> Option<String> {
    let words: Vec<String> = text
        .split(|c: char| !c.is_alphanumeric())
        .filter(|word| !word.is_empty())
        .map(|word| {
            let word = word.to_lowercase();
            // A one-letter prefix matches nearly every session and is slow to expand; it must match a whole word.
            if word.chars().count() == 1 {
                format!("\"{word}\"")
            } else {
                format!("\"{word}\"*")
            }
        })
        .collect();
    (!words.is_empty()).then(|| words.join(" AND "))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::cli_history::reader::Entry;

    fn file(source: Source, path: &str) -> FoundFile {
        FoundFile {
            source,
            path: PathBuf::from(path),
            size: 1,
            modified: 1,
            config_dir: None,
        }
    }

    fn session(id: &str, updated_at: i64, prompt: &str, reply: &str) -> Session {
        Session {
            id: id.into(),
            cwd: Some("/tmp/demo".into()),
            updated_at: Some(updated_at),
            entries: vec![
                Entry::Prompt {
                    text: prompt.into(),
                    at: None,
                },
                Entry::Reply { text: reply.into() },
            ],
            ..Session::default()
        }
    }

    fn search(index: &Index, text: &str, source: Option<Source>) -> Matches {
        index
            .search(&Query {
                text,
                source,
                exclude: &HashSet::new(),
                limit: 100,
            })
            .unwrap()
    }

    fn ids(matches: &Matches) -> Vec<&str> {
        matches
            .sessions
            .iter()
            .map(|session| session.id.as_str())
            .collect()
    }

    fn sample() -> Index {
        let mut index = Index::in_memory().unwrap();
        index
            .write(
                &[],
                &[
                    (
                        file(Source::Claude, "/c/a.jsonl"),
                        vec![session("a", 300, "Add a per-origin rate limit", "Done.")],
                    ),
                    (
                        file(Source::Codex, "/x/b.jsonl"),
                        vec![session(
                            "b",
                            500,
                            "Throttle file watcher events",
                            "Used a rate-limiting queue.",
                        )],
                    ),
                    (
                        file(Source::Claude, "/c/c.jsonl"),
                        vec![session(
                            "c",
                            100,
                            "Rate limit the login endpoint",
                            "Sliding window.",
                        )],
                    ),
                    (
                        file(Source::Claude, "/c/d.jsonl"),
                        vec![session("d", 900, "Write release notes", "Written.")],
                    ),
                ],
            )
            .unwrap();
        index
    }

    #[test]
    fn matches_come_newest_first_from_prompts_and_replies() {
        let matches = search(&sample(), "rate limit", None);
        assert_eq!(ids(&matches), vec!["b", "a", "c"]);
        assert_eq!(matches.total, 3);
    }

    #[test]
    fn every_word_must_match_the_start_of_a_word() {
        let index = sample();
        assert_eq!(ids(&search(&index, "rate lim", None)), vec!["b", "a", "c"]);
        assert_eq!(ids(&search(&index, "rate login", None)), vec!["c"]);
        assert!(search(&index, "imit", None).sessions.is_empty());
    }

    #[test]
    fn the_agent_filter_narrows_the_list_but_not_the_counts() {
        let matches = search(&sample(), "rate", Some(Source::Claude));
        assert_eq!(ids(&matches), vec!["a", "c"]);
        assert_eq!(
            matches.counts,
            vec![
                SourceCount {
                    source: Source::Claude,
                    count: 2
                },
                SourceCount {
                    source: Source::Codex,
                    count: 1
                },
            ]
        );
    }

    #[test]
    fn an_empty_query_lists_everything_newest_first() {
        assert_eq!(
            ids(&search(&sample(), "  ", None)),
            vec!["d", "b", "a", "c"]
        );
    }

    #[test]
    fn excluded_sessions_are_neither_listed_nor_counted() {
        let index = sample();
        let exclude = HashSet::from(["a".to_string()]);
        let matches = index
            .search(&Query {
                text: "rate",
                source: None,
                exclude: &exclude,
                limit: 100,
            })
            .unwrap();
        assert_eq!(ids(&matches), vec!["b", "c"]);
        assert_eq!(matches.total, 2);
    }

    #[test]
    fn a_snippet_marks_where_a_reply_matched() {
        let matches = search(&sample(), "queue", None);
        let snippet = matches.sessions[0].snippet.clone().unwrap();
        assert!(snippet.contains("\u{2}queue\u{3}"), "{snippet}");
    }

    #[test]
    fn rereading_a_file_replaces_its_sessions_and_a_gone_file_drops_them() {
        let mut index = sample();
        index
            .write(
                &[PathBuf::from("/x/b.jsonl")],
                &[(
                    file(Source::Claude, "/c/a.jsonl"),
                    vec![session("a", 1000, "Add a per-origin cache", "Done.")],
                )],
            )
            .unwrap();
        assert_eq!(ids(&search(&index, "rate", None)), vec!["c"]);
        assert_eq!(ids(&search(&index, "cache", None)), vec!["a"]);
        assert!(
            !index
                .known_files()
                .unwrap()
                .contains_key(Path::new("/x/b.jsonl"))
        );
    }

    #[test]
    fn the_newer_copy_of_a_moved_session_wins() {
        let mut index = sample();
        index
            .write(
                &[],
                &[(
                    file(Source::Claude, "/other-account/a.jsonl"),
                    vec![session("a", 200, "An older copy", "Old.")],
                )],
            )
            .unwrap();
        let matches = search(&index, "", Some(Source::Claude));
        assert_eq!(matches.total, 4);
        assert_eq!(
            index.location(Source::Claude, "a").unwrap().unwrap().path,
            PathBuf::from("/c/a.jsonl")
        );
    }

    #[test]
    fn sessions_without_a_prompt_are_not_indexed() {
        let mut index = Index::in_memory().unwrap();
        let empty = Session {
            id: "e".into(),
            ..Session::default()
        };
        index
            .write(&[], &[(file(Source::Gemini, "/g/e.jsonl"), vec![empty])])
            .unwrap();
        assert_eq!(search(&index, "", None).total, 0);
    }

    #[test]
    fn quotes_in_a_query_cannot_break_the_expression() {
        assert_eq!(
            match_expression("say \"hi\" OR"),
            Some("\"say\"* AND \"hi\"* AND \"or\"*".into())
        );
    }
}
