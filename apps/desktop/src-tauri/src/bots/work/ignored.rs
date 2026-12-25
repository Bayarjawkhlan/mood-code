use std::collections::HashMap;

use ignore::gitignore::{Gitignore, GitignoreBuilder};

// What Git would leave out, worked out from the text of the ignore files alone.
pub struct Rules {
    folders: HashMap<String, Gitignore>,
    // For every folder, weakest last: the project's own list, then the user's.
    everywhere: Vec<Gitignore>,
}

fn parse(text: &str) -> Gitignore {
    let mut builder = GitignoreBuilder::new("");
    // `Build` and `build` are one folder there, as Git has it too.
    let _ = builder.case_insensitive(cfg!(any(target_os = "macos", windows)));
    for line in text.trim_start_matches('\u{feff}').lines() {
        let _ = builder.add_line(None, line);
    }
    builder.build().unwrap_or_else(|_| Gitignore::empty())
}

impl Rules {
    pub fn new(everywhere: &[String]) -> Self {
        Self {
            folders: HashMap::new(),
            everywhere: everywhere.iter().map(|text| parse(text)).collect(),
        }
    }

    pub fn add(&mut self, folder: &str, text: &str) {
        self.folders.insert(folder.to_string(), parse(text));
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
        let mut rules = Rules::new(&["*.tmp\n".into(), ".DS_Store\n*.log\n".into()]);
        rules.add("", "dist/\n/only-top\n*.log\n");
        rules.add("apps/site", "!keep.log\nbuild\n");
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
}
