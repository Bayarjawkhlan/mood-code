use serde::Serialize;
use tokio::process::Command;

use crate::error::{AppError, AppResult};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitFile {
    path: String,
    code: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitStatus {
    is_repo: bool,
    branch: Option<String>,
    files: Vec<GitFile>,
}

#[tauri::command]
pub async fn git_status(root: String) -> AppResult<GitStatus> {
    let output = Command::new("git")
        .args([
            "status",
            "--porcelain=v1",
            "--branch",
            "--untracked-files=all",
        ])
        .current_dir(&root)
        .output()
        .await
        .map_err(|error| AppError::msg(format!("git is not available: {error}")))?;
    if !output.status.success() {
        return Ok(GitStatus {
            is_repo: false,
            branch: None,
            files: Vec::new(),
        });
    }
    let text = String::from_utf8_lossy(&output.stdout);
    let mut branch = None;
    let mut files = Vec::new();
    for line in text.lines() {
        if let Some(header) = line.strip_prefix("## ") {
            let name = header.split("...").next().unwrap_or(header);
            branch = Some(name.trim_start_matches("No commits yet on ").to_string());
        } else if line.len() > 3 {
            let path = line[3..].rsplit(" -> ").next().unwrap_or(&line[3..]);
            files.push(GitFile {
                path: path.trim_matches('"').to_string(),
                code: line[..2].trim().to_string(),
            });
        }
    }
    Ok(GitStatus {
        is_repo: true,
        branch,
        files,
    })
}
