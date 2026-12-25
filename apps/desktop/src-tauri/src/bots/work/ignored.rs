use std::collections::HashMap;

use ignore::gitignore::{Gitignore, GitignoreBuilder};
use serde::{Deserialize, Serialize};

use super::changes::join;
use super::rules::{Hold, Settled, Stop};

// All lists of a run together. Reading them takes hundreds of times their size in memory.
pub const RULES_MAX_BYTES: usize = 256 * 1024;

// A list that counts for every folder, with the name it has for the owner.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Everywhere {
    pub file: String,
    pub text: String,
}

// What Git would leave out, worked out from the text of the ignore files alone.
pub struct Rules {
    folders: HashMap<String, Gitignore>,
    // For every folder, weakest last: the project's own list, then the user's.
    everywhere: Vec<Gitignore>,
    bytes_left: usize,
}

// None when it cannot be read, which must not pass for a list that ignores nothing.
fn parse(text: &str) -> Option<Gitignore> {
    let mut builder = GitignoreBuilder::new("");
    // `Build` and `build` are one folder there, as Git has it too.
    let _ = builder.case_insensitive(cfg!(any(target_os = "macos", windows)));
    for line in text.trim_start_matches('\u{feff}').lines() {
        builder.add_line(None, line).ok()?;
    }
    builder.build().ok()
}

impl Rules {
    pub fn new(everywhere: &[Everywhere]) -> Settled<Self> {
        let mut rules = Self {
            folders: HashMap::new(),
            everywhere: Vec::new(),
            bytes_left: RULES_MAX_BYTES,
        };
        for list in everywhere {
            let read = rules.read(&list.file, &list.text)?;
            rules.everywhere.push(read);
        }
        Ok(rules)
    }

    fn read(&mut self, file: &str, text: &str) -> Settled<Gitignore> {
        let left = self.bytes_left.checked_sub(text.len());
        self.bytes_left = left.unwrap_or(0);
        left.and_then(|_| parse(text))
            .ok_or_else(|| Stop::Hold(Hold::IgnoreList { file: file.into() }))
    }

    pub fn add(&mut self, folder: &str, text: &str) -> Settled<()> {
        let read = self.read(&join(folder, ".gitignore"), text)?;
        self.folders.insert(folder.to_string(), read);
        Ok(())
    }

    // For an entry whose folder is not ignored itself: below an ignored one everything is.
    pub fn ignores(&self, path: &str, is_folder: bool) -> bool {
        let mut from = path.len();
        while from > 0 {
            from = path[..from].rfind('/').unwrap_or(0);
            let rest = path[from..].trim_start_matches('/');
            if let Some(rules) = self.folders.get(&path[..from]) {
                let found = rules.matched(rest, is_folder);
                if !found.is_none() {
                    return found.is_ignore();
                }
            }
        }
        self.everywhere
            .iter()
            .map(|rules| rules.matched(path, is_folder))
            .find(|found| !found.is_none())
            .is_some_and(|found| found.is_ignore())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_nearest_list_decides_as_in_git() {
        let list = |text: &str| Everywhere {
            file: "x".into(),
            text: text.into(),
        };
        let mut rules = Rules::new(&[list("*.tmp\n"), list(".DS_Store\n*.log\n")]).unwrap();
        rules.add("", "dist/\n/only-top\n*.log\n").unwrap();
        rules.add("apps/site", "!keep.log\nbuild\n").unwrap();
        for (path, is_folder) in [
            ("dist", true),
            ("apps/dist", true),
            ("only-top", false),
            ("a.log", false),
            ("apps/site/b.log", false),
            ("apps/site/deep/build", true),
            ("apps/.DS_Store", false),
            ("x.tmp", false),
        ] {
            assert!(rules.ignores(path, is_folder), "{path}");
        }
        for (path, is_folder) in [
            ("dist", false),
            ("apps/only-top", false),
            ("apps/site/keep.log", false),
            ("apps/build", true),
            ("a.txt", false),
        ] {
            assert!(!rules.ignores(path, is_folder), "{path}");
        }
    }

    #[test]
    fn a_list_that_cannot_be_read_is_not_taken_for_an_empty_one() {
        let hold = |file: &str| Hold::IgnoreList { file: file.into() };
        let mut rules = Rules::new(&[]).unwrap();
        let half = "# a note\n".repeat(RULES_MAX_BYTES / 15);
        rules.add("a", &half).unwrap();
        let too_many = "a/b/*.tmp\n".repeat(RULES_MAX_BYTES / 15);
        for (folder, text, left) in [
            ("b", half.as_str(), rules),
            ("c", too_many.as_str(), Rules::new(&[]).unwrap()),
        ] {
            let mut left = left;
            assert!(
                matches!(left.add(folder, text), Err(Stop::Hold(held)) if held == hold(&format!("{folder}/.gitignore")))
            );
        }
        let list = Everywhere {
            file: "info/exclude".into(),
            text: "x".repeat(RULES_MAX_BYTES + 1),
        };
        assert!(
            matches!(Rules::new(&[list]), Err(Stop::Hold(held)) if held == hold("info/exclude"))
        );
    }
}
