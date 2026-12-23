use std::fs;
use std::path::{Path, PathBuf};

use regex::{Captures, Regex};

use super::repo::line;
use crate::error::{AppError, AppResult};

// Tools write absolute paths into the folders they fill: a Python environment names the checkout it was made in, so a
// copy of it would import the owner's code and test that. The copy gets its own path in their place.

const MAX_BYTES: u64 = 1024 * 1024;

pub struct Places {
    // The owner's folder as Git and as the project know it, each with its place in the copy.
    pairs: Vec<(String, String)>,
}

impl Places {
    pub fn new(top: &Path, owner: &Path, project: &Path) -> AppResult<Self> {
        let from = PathBuf::from(line(owner, &["rev-parse", "--show-toplevel"])?);
        let mut pairs = vec![(from.clone(), top), (owner.to_path_buf(), project)];
        if let Ok(real) = from.canonicalize() {
            pairs.push((real, top));
        }
        let mut pairs: Vec<(String, String)> = pairs
            .into_iter()
            .map(|(from, to)| {
                (
                    from.to_string_lossy().into_owned(),
                    to.to_string_lossy().trim_end_matches('/').to_string(),
                )
            })
            .collect();
        // The longest first, so a project's own folder is not taken for the one above it.
        pairs.sort_by_key(|(from, _)| std::cmp::Reverse(from.len()));
        pairs.dedup();
        Ok(Self { pairs })
    }

    fn pattern(from: &str) -> AppResult<Regex> {
        // `/code/app` is not a part of `/code/app-two`.
        Regex::new(&format!(r"{}([^\w.@+-]|$)", regex::escape(from)))
            .map_err(|error| AppError::msg(error.to_string()))
    }

    fn replaced(&self, text: &str) -> AppResult<String> {
        let mut text = text.to_string();
        for (from, to) in &self.pairs {
            text = Self::pattern(from)?
                .replace_all(&text, |found: &Captures<'_>| format!("{to}{}", &found[1]))
                .into_owned();
        }
        Ok(text)
    }

    fn is_named_in(&self, text: &str) -> AppResult<bool> {
        for (from, _) in &self.pairs {
            if Self::pattern(from)?.is_match(text) {
                return Ok(true);
            }
        }
        Ok(false)
    }

    pub fn move_into(&self, folder: &Path) -> AppResult<()> {
        if folder.join("pyvenv.cfg").is_file() {
            self.move_python(folder)?;
        }
        if folder
            .file_name()
            .is_some_and(|name| name == "node_modules")
        {
            self.move_links(folder)?;
        }
        Ok(())
    }

    fn move_python(&self, folder: &Path) -> AppResult<()> {
        let mut files = files_in(&folder.join("bin"));
        for lib in ["lib", "lib64"] {
            for version in entries(&folder.join(lib)) {
                files.extend(
                    files_in(&version.join("site-packages"))
                        .into_iter()
                        .filter(|file| says_where(file)),
                );
            }
        }
        for file in files {
            if fs::metadata(&file)?.len() > MAX_BYTES {
                continue;
            }
            let bytes = fs::read(&file)?;
            let Ok(text) = String::from_utf8(bytes) else {
                continue;
            };
            if !self.is_named_in(&text)? {
                continue;
            }
            let moved = with_long_interpreter(&self.replaced(&text)?);
            fs::write(&file, &moved)?;
            if self.is_named_in(&moved)? {
                return Err(AppError::msg(format!(
                    "{} points to your own checkout, so the check would test the code there",
                    file.strip_prefix(folder).unwrap_or(&file).display()
                )));
            }
        }
        Ok(())
    }

    // `npm link` and some workspaces link to a package by its whole path.
    fn move_links(&self, folder: &Path) -> AppResult<()> {
        let mut all = entries(folder);
        let scopes: Vec<PathBuf> = all
            .iter()
            .filter(|path| {
                path.file_name()
                    .is_some_and(|name| name.to_string_lossy().starts_with('@'))
            })
            .flat_map(|scope| entries(scope))
            .collect();
        all.extend(scopes);
        for link in all {
            let Ok(target) = fs::read_link(&link) else {
                continue;
            };
            let target = target.to_string_lossy();
            if !target.starts_with('/') || !self.is_named_in(&target)? {
                continue;
            }
            #[cfg(unix)]
            {
                fs::remove_file(&link)?;
                std::os::unix::fs::symlink(self.replaced(&target)?, &link)?;
            }
        }
        Ok(())
    }
}

fn says_where(file: &Path) -> bool {
    let name = file.file_name().unwrap_or_default().to_string_lossy();
    let kind = file.extension().unwrap_or_default().to_string_lossy();
    matches!(kind.as_ref(), "pth" | "egg-link") || name.starts_with("__editable__")
}

fn entries(dir: &Path) -> Vec<PathBuf> {
    fs::read_dir(dir)
        .map(|found| found.flatten().map(|entry| entry.path()).collect())
        .unwrap_or_default()
}

// Not through links: they lead to the interpreter outside.
fn files_in(dir: &Path) -> Vec<PathBuf> {
    entries(dir)
        .into_iter()
        .filter(|path| fs::symlink_metadata(path).is_ok_and(|meta| meta.is_file()))
        .collect()
}

// The kernel cuts the first line of a script at a space, and the copy lies under `Application Support`. This is the
// form pip writes for such a path: sh starts Python, and Python reads the same lines as a string.
fn with_long_interpreter(text: &str) -> String {
    let Some((first, rest)) = text.split_once('\n') else {
        return text.to_string();
    };
    match first.strip_prefix("#!") {
        Some(program) if program.starts_with('/') && program.contains("python") => {
            format!("#!/bin/sh\n'''exec' \"{program}\" \"$0\" \"$@\"\n' '''\n{rest}")
        }
        _ => text.to_string(),
    }
}
