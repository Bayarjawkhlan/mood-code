use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use rusqlite::types::ValueRef;
use rusqlite::{Connection, OpenFlags, params_from_iter};
use serde::{Deserialize, Serialize};

use crate::error::{AppError, AppResult, blocking};

const MAX_TABLES: usize = 500;
const MAX_PAGE_ROWS: u32 = 200;
const MAX_CELL_CHARS: usize = 500;
// A file from outside can hold a table that takes minutes to read.
const TIME_LIMIT: Duration = Duration::from_secs(5);
const STEPS_BETWEEN_CHECKS: i32 = 10_000;

#[derive(Serialize, Debug, PartialEq, Clone)]
#[serde(rename_all = "camelCase")]
pub struct DatabaseTable {
    pub name: String,
    pub columns: Vec<String>,
}

#[derive(Deserialize, Debug, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct RowsQuery {
    pub table: String,
    pub offset: u32,
    pub limit: u32,
    pub search: String,
    pub sort_column: Option<String>,
    pub is_descending: bool,
}

#[derive(Serialize, Debug, PartialEq, Clone)]
#[serde(rename_all = "camelCase")]
pub struct DatabaseRows {
    pub rows: Vec<Vec<Option<String>>>,
    pub has_more: bool,
    // None when counting takes too long.
    pub total: Option<u64>,
}

fn uri_of(path: &Path, options: &str) -> String {
    let encoded = path
        .to_string_lossy()
        .replace('%', "%25")
        .replace('?', "%3f")
        .replace('#', "%23");
    #[cfg(windows)]
    let encoded = format!(
        "/{}",
        encoded.trim_start_matches(r"\\?\").replace('\\', "/")
    );
    format!("file:{encoded}?{options}")
}

fn open(path: &Path) -> AppResult<Connection> {
    crate::system::guarded::refuse_key(path)?;
    let mut wal = path.as_os_str().to_owned();
    wal.push("-wal");
    // Reading in the normal way can leave `-shm` and `-wal` files in the project. Without a `-wal` file nobody is
    // writing, so the file can be read as one that never changes.
    let options = if Path::new(&wal).exists() {
        "mode=ro"
    } else {
        "mode=ro&immutable=1"
    };
    let flags = OpenFlags::SQLITE_OPEN_READ_ONLY
        | OpenFlags::SQLITE_OPEN_URI
        | OpenFlags::SQLITE_OPEN_NO_MUTEX;
    let mut connection = Connection::open_with_flags(uri_of(path, options), flags)?;
    connection.busy_timeout(TIME_LIMIT)?;
    connection.execute_batch("PRAGMA trusted_schema = OFF; PRAGMA query_only = ON;")?;
    let start = Instant::now();
    connection.progress_handler(
        STEPS_BETWEEN_CHECKS,
        Some(move || start.elapsed() > TIME_LIMIT),
    )?;
    Ok(connection)
}

fn quoted(name: &str) -> String {
    format!("\"{}\"", name.replace('"', "\"\""))
}

fn columns_of(connection: &Connection, table: &str) -> AppResult<Vec<String>> {
    let mut statement = connection.prepare("SELECT name FROM pragma_table_info(?1)")?;
    let names = statement.query_map([table], |row| row.get(0))?;
    Ok(names.collect::<Result<_, _>>()?)
}

// Real tables only: a view or a virtual table runs whatever the file says.
fn names_of(connection: &Connection) -> AppResult<Vec<String>> {
    let mut statement = connection.prepare(
        "SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\' \
         AND sql NOT LIKE 'CREATE VIRTUAL%' ORDER BY name LIMIT ?1",
    )?;
    let names = statement.query_map([MAX_TABLES as i64], |row| row.get(0))?;
    Ok(names.collect::<Result<_, _>>()?)
}

pub fn tables(path: &Path) -> AppResult<Vec<DatabaseTable>> {
    let connection = open(path)?;
    names_of(&connection)?
        .into_iter()
        .map(|name| {
            let columns = columns_of(&connection, &name)?;
            Ok(DatabaseTable { name, columns })
        })
        .collect()
}

fn cell(value: ValueRef<'_>) -> Option<String> {
    match value {
        ValueRef::Null => None,
        ValueRef::Integer(number) => Some(number.to_string()),
        ValueRef::Real(number) => Some(number.to_string()),
        ValueRef::Text(text) => {
            let text = String::from_utf8_lossy(text);
            let mut shown: String = text.chars().take(MAX_CELL_CHARS).collect();
            if shown.len() < text.len() {
                shown.push('…');
            }
            Some(shown)
        }
        ValueRef::Blob(bytes) => Some(format!("BLOB ({} bytes)", bytes.len())),
    }
}

fn like_pattern(search: &str) -> String {
    let escaped = search
        .replace('\\', "\\\\")
        .replace('%', "\\%")
        .replace('_', "\\_");
    format!("%{escaped}%")
}

pub fn rows(path: &Path, query: &RowsQuery) -> AppResult<DatabaseRows> {
    let connection = open(path)?;
    if !names_of(&connection)?.contains(&query.table) {
        return Err(AppError::msg("The table no longer exists."));
    }
    let columns = columns_of(&connection, &query.table)?;
    let search = query.search.trim();
    let filter = if search.is_empty() || columns.is_empty() {
        String::new()
    } else {
        let tests: Vec<_> = columns
            .iter()
            .map(|column| format!("CAST({} AS TEXT) LIKE ?1 ESCAPE '\\'", quoted(column)))
            .collect();
        format!(" WHERE {}", tests.join(" OR "))
    };
    let values: Vec<String> = if filter.is_empty() {
        Vec::new()
    } else {
        vec![like_pattern(search)]
    };
    let order = match &query.sort_column {
        Some(column) if columns.contains(column) => {
            let direction = if query.is_descending { "DESC" } else { "ASC" };
            format!(" ORDER BY {} {direction}", quoted(column))
        }
        _ => String::new(),
    };
    let from = format!("FROM {}{filter}", quoted(&query.table));
    let limit = query.limit.clamp(1, MAX_PAGE_ROWS) as usize;
    let mut statement = connection.prepare(&format!(
        "SELECT * {from}{order} LIMIT {} OFFSET {}",
        limit + 1,
        query.offset
    ))?;
    let width = statement.column_count();
    let mut found = statement.query(params_from_iter(&values))?;
    let mut rows = Vec::new();
    while let Some(row) = found.next()? {
        let cells = (0..width).map(|index| row.get_ref(index).map(cell));
        rows.push(cells.collect::<Result<Vec<_>, _>>()?);
    }
    let has_more = rows.len() > limit;
    rows.truncate(limit);
    let total = connection
        .query_row(
            &format!("SELECT COUNT(*) {from}"),
            params_from_iter(&values),
            |row| row.get::<_, i64>(0),
        )
        .ok()
        .and_then(|count| u64::try_from(count).ok());
    Ok(DatabaseRows {
        rows,
        has_more,
        total,
    })
}

#[tauri::command]
pub async fn preview_tables(path: PathBuf) -> AppResult<Vec<DatabaseTable>> {
    blocking(move || tables(&path)).await
}

#[tauri::command]
pub async fn preview_rows(path: PathBuf, query: RowsQuery) -> AppResult<DatabaseRows> {
    blocking(move || rows(&path, &query)).await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn database() -> (tempfile::TempDir, PathBuf) {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("a shop?.db");
        let connection = Connection::open(&path).unwrap();
        connection
            .execute_batch(
                "CREATE TABLE \"odd \"\"name\" (id INTEGER, label TEXT, data BLOB);
                 INSERT INTO \"odd \"\"name\" VALUES (1, 'ten%', x'0102'), (2, 'tent', NULL), (10, 'other', NULL);
                 CREATE TABLE empty (id INTEGER);
                 CREATE VIEW endless AS WITH RECURSIVE n(x) AS (SELECT 1 UNION ALL SELECT x FROM n) SELECT x FROM n;",
            )
            .unwrap();
        (dir, path)
    }

    fn asked(table: &str) -> RowsQuery {
        RowsQuery {
            table: table.into(),
            limit: 2,
            ..RowsQuery::default()
        }
    }

    #[test]
    fn lists_tables_but_no_views() {
        let (_dir, path) = database();
        let names: Vec<_> = tables(&path)
            .unwrap()
            .into_iter()
            .map(|table| table.name)
            .collect();
        assert_eq!(names, ["empty", "odd \"name"]);
        assert!(rows(&path, &asked("endless")).is_err());
    }

    #[test]
    fn reads_one_page_and_says_whether_more_follow() {
        let (_dir, path) = database();
        let page = rows(&path, &asked("odd \"name")).unwrap();
        assert_eq!(page.total, Some(3));
        assert!(page.has_more);
        assert_eq!(
            page.rows[0],
            [
                Some("1".into()),
                Some("ten%".into()),
                Some("BLOB (2 bytes)".into())
            ]
        );
        assert_eq!(page.rows[1][2], None);
        let rest = RowsQuery {
            offset: 2,
            ..asked("odd \"name")
        };
        assert!(!rows(&path, &rest).unwrap().has_more);
    }

    #[test]
    fn sorts_by_value_and_searches_for_the_text_itself() {
        let (_dir, path) = database();
        let sorted = RowsQuery {
            sort_column: Some("id".into()),
            is_descending: true,
            ..asked("odd \"name")
        };
        assert_eq!(
            rows(&path, &sorted).unwrap().rows[0][0].as_deref(),
            Some("10")
        );
        let search = RowsQuery {
            search: "n%".into(),
            ..asked("odd \"name")
        };
        assert_eq!(rows(&path, &search).unwrap().total, Some(1));
        let injected = RowsQuery {
            sort_column: Some("id; DROP TABLE empty".into()),
            ..asked("empty")
        };
        assert_eq!(rows(&path, &injected).unwrap().rows.len(), 0);
    }

    #[test]
    fn leaves_no_files_beside_the_database() {
        let (dir, path) = database();
        tables(&path).unwrap();
        assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 1);
    }
}
