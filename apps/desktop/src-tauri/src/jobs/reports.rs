use std::io::ErrorKind;
use std::path::{Path, PathBuf};

use tauri::AppHandle;

use crate::app::store::data_dir;
use crate::error::{AppError, AppResult, blocking};
use crate::workspace::fs::write_atomic;

// Mirrors MAX_REPORT_CHARS in src/features/jobs/constants.ts.
const MAX_CHARS: usize = 200_000;
const MAX_ID_CHARS: usize = 80;

// The id is part of a path, so nothing that could lead out of the folder gets through.
fn file_of(dir: &Path, job_id: &str) -> AppResult<PathBuf> {
    let is_plain = !job_id.is_empty()
        && job_id.len() <= MAX_ID_CHARS
        && job_id
            .chars()
            .all(|char| char.is_ascii_alphanumeric() || matches!(char, '-' | '_'));
    if !is_plain {
        return Err(AppError::msg("A job with this id cannot have a report"));
    }
    Ok(dir.join("reports").join(format!("{job_id}.md")))
}

fn save(dir: &Path, job_id: &str, text: &str) -> AppResult<()> {
    let file = file_of(dir, job_id)?;
    if text.chars().count() > MAX_CHARS {
        return Err(AppError::msg("The report is too long"));
    }
    std::fs::create_dir_all(dir.join("reports"))?;
    write_atomic(&file, text.as_bytes())
}

fn read(dir: &Path, job_id: &str) -> AppResult<String> {
    std::fs::read_to_string(file_of(dir, job_id)?).map_err(|error| match error.kind() {
        ErrorKind::NotFound => AppError::msg("The report's file is gone"),
        _ => error.into(),
    })
}

fn remove(dir: &Path, job_id: &str) -> AppResult<()> {
    match std::fs::remove_file(file_of(dir, job_id)?) {
        Err(error) if error.kind() != ErrorKind::NotFound => Err(error.into()),
        _ => Ok(()),
    }
}

#[tauri::command]
pub async fn job_report_save(app: AppHandle, job_id: String, text: String) -> AppResult<()> {
    let dir = data_dir(&app)?;
    blocking(move || save(&dir, &job_id, &text)).await
}

#[tauri::command]
pub async fn job_report_read(app: AppHandle, job_id: String) -> AppResult<String> {
    let dir = data_dir(&app)?;
    blocking(move || read(&dir, &job_id)).await
}

#[tauri::command]
pub async fn job_report_remove(app: AppHandle, job_id: String) -> AppResult<()> {
    let dir = data_dir(&app)?;
    blocking(move || remove(&dir, &job_id)).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_report_stays_in_its_folder_whatever_the_job_is_called() {
        let dir = tempfile::tempdir().unwrap();
        for id in ["", "..", "../state", "a/b", "a\\b", "/etc/x", "a.md", "ä"] {
            assert!(save(dir.path(), id, "x").is_err(), "{id}");
            assert!(remove(dir.path(), id).is_err(), "{id}");
        }
        assert!(save(dir.path(), &"a".repeat(MAX_ID_CHARS + 1), "x").is_err());
        assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 0);

        save(dir.path(), "6f1c-1", "# Found\n").unwrap();
        save(dir.path(), "6f1c-1", "# Found more\n").unwrap();
        assert_eq!(read(dir.path(), "6f1c-1").unwrap(), "# Found more\n");
        remove(dir.path(), "6f1c-1").unwrap();
        remove(dir.path(), "6f1c-1").unwrap();
        assert!(read(dir.path(), "6f1c-1").is_err());
    }

    #[test]
    fn a_report_that_is_too_long_is_not_cut() {
        let dir = tempfile::tempdir().unwrap();
        save(dir.path(), "a", &"ü".repeat(MAX_CHARS)).unwrap();
        assert!(save(dir.path(), "a", &"x".repeat(MAX_CHARS + 1)).is_err());
        assert_eq!(read(dir.path(), "a").unwrap().chars().count(), MAX_CHARS);
    }
}
