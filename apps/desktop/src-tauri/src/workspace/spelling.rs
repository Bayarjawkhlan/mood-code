use std::collections::HashMap;
use std::path::{Path, PathBuf};

// How the open tabs name their files. A link or another case names the same file, and its unsaved text counts for both.
pub struct Spellings<'a> {
    texts: &'a HashMap<String, String>,
    places: HashMap<PathBuf, &'a str>,
}

impl<'a> Spellings<'a> {
    pub fn new(texts: &'a HashMap<String, String>) -> Self {
        let places = texts
            .keys()
            .filter_map(|path| Some((Path::new(path).canonicalize().ok()?, path.as_str())))
            .collect();
        Self { texts, places }
    }

    pub fn of(&self, path: &str) -> String {
        if self.places.is_empty() || self.texts.contains_key(path) {
            return path.to_owned();
        }
        let place = Path::new(path).canonicalize();
        let known = place.ok().and_then(|place| self.places.get(&place));
        known.map_or_else(|| path.to_owned(), |own| (*own).to_owned())
    }
}
