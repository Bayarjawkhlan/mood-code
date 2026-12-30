use std::collections::{BTreeSet, HashMap, HashSet};

use serde::{Deserialize, Serialize};

pub const SAVED_VERSION: u32 = 1;
const FIRST_VOLUME: f32 = 0.5;

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Track {
    pub id: String,
    pub title: String,
    pub artist: Option<String>,
    pub seconds: Option<f64>,
    pub is_default: bool,
    pub source: Option<String>,
    pub license: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Saved {
    pub version: u32,
    pub order: Vec<String>,
    pub off: BTreeSet<String>,
    pub defaults_on: bool,
    pub folder: Option<String>,
    pub volume: f32,
    pub shuffle: bool,
    pub last: Option<String>,
}

impl Default for Saved {
    fn default() -> Self {
        Self {
            version: SAVED_VERSION,
            order: Vec::new(),
            off: BTreeSet::new(),
            defaults_on: true,
            folder: None,
            volume: FIRST_VOLUME,
            shuffle: false,
            last: None,
        }
    }
}

struct Random(u64);

impl Random {
    fn below(&mut self, end: usize) -> usize {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        usize::try_from(self.0 % (end.max(1) as u64)).unwrap_or(0)
    }

    fn mix(&mut self, ids: &mut [String]) {
        for end in (1..ids.len()).rev() {
            ids.swap(end, self.below(end + 1));
        }
    }
}

pub struct Playlist {
    pub saved: Saved,
    tracks: HashMap<String, Track>,
    // Shuffled tracks still to play, the next one last.
    bag: Vec<String>,
    played: Vec<String>,
    random: Random,
}

impl Playlist {
    pub fn new(saved: Saved, defaults: Vec<Track>, seed: u64) -> Self {
        let mut playlist = Self {
            saved,
            tracks: HashMap::new(),
            bag: Vec::new(),
            played: Vec::new(),
            random: Random(seed | 1),
        };
        playlist.add_defaults(defaults);
        playlist
    }

    fn add_defaults(&mut self, defaults: Vec<Track>) {
        let is_known =
            |id: &str| is_file(id) || defaults.iter().any(|track| track.id.as_str() == id);
        self.saved.order.retain(|id| is_known(id));
        let mut at = self
            .saved
            .order
            .iter()
            .rposition(|id| !is_file(id))
            .map_or(0, |index| index + 1);
        for track in defaults {
            if !self.saved.order.contains(&track.id) {
                self.saved.order.insert(at, track.id.clone());
                at += 1;
            }
            self.tracks.insert(track.id.clone(), track);
        }
    }

    pub fn set_files(&mut self, files: Vec<Track>, is_whole: bool) {
        self.tracks.retain(|id, _| !is_file(id));
        if is_whole {
            let known: BTreeSet<&str> = files.iter().map(|track| track.id.as_str()).collect();
            let is_there = |id: &String| !is_file(id) || known.contains(id.as_str());
            self.saved.order.retain(is_there);
            self.saved.off.retain(is_there);
        }
        let placed: BTreeSet<String> = self.saved.order.iter().cloned().collect();
        for track in files {
            if !placed.contains(&track.id) {
                self.saved.order.push(track.id.clone());
                if self.saved.shuffle {
                    let at = self.random.below(self.bag.len() + 1);
                    self.bag.insert(at, track.id.clone());
                }
            }
            self.tracks.insert(track.id.clone(), track);
        }
    }

    // For a drive that is not connected: its files can't play, but their places in the order are kept.
    pub fn hide_files(&mut self) {
        self.tracks.retain(|id, _| !is_file(id));
    }

    pub fn rows(&self) -> impl Iterator<Item = &Track> {
        self.saved.order.iter().filter_map(|id| self.tracks.get(id))
    }

    pub fn track(&self, id: &str) -> Option<&Track> {
        self.tracks.get(id)
    }

    pub fn is_on(&self, id: &str) -> bool {
        !self.saved.off.contains(id)
    }

    pub fn is_playable(&self, id: &str) -> bool {
        self.is_on(id)
            && self
                .tracks
                .get(id)
                .is_some_and(|track| !track.is_default || self.saved.defaults_on)
    }

    fn playable(&self) -> impl DoubleEndedIterator<Item = &String> {
        self.saved.order.iter().filter(|id| self.is_playable(id))
    }

    pub fn playable_count(&self) -> usize {
        self.playable().count()
    }

    pub fn all_playable_in(&self, ids: &HashSet<String>) -> bool {
        self.playable().all(|id| ids.contains(id))
    }

    pub fn set_order(&mut self, ids: Vec<String>) {
        let mut order: Vec<String> = Vec::with_capacity(self.saved.order.len());
        let known: BTreeSet<&String> = self.saved.order.iter().collect();
        let mut seen = BTreeSet::new();
        for id in ids {
            if known.contains(&id) && seen.insert(id.clone()) {
                order.push(id);
            }
        }
        order.extend(
            self.saved
                .order
                .iter()
                .filter(|id| !seen.contains(*id))
                .cloned(),
        );
        self.saved.order = order;
    }

    pub fn reset_order(&mut self, defaults: &[Track]) {
        let mut files: Vec<String> = self
            .saved
            .order
            .iter()
            .filter(|id| is_file(id))
            .cloned()
            .collect();
        files.sort_by_key(|id| id.to_lowercase());
        self.saved.order = defaults
            .iter()
            .map(|track| track.id.clone())
            .chain(files)
            .collect();
    }

    pub fn set_on(&mut self, id: &str, on: bool) {
        if on {
            self.saved.off.remove(id);
        } else {
            self.saved.off.insert(id.to_owned());
        }
        self.bag.clear();
    }

    pub fn set_defaults_on(&mut self, on: bool) {
        self.saved.defaults_on = on;
        self.bag.clear();
    }

    pub fn set_shuffle(&mut self, on: bool) {
        self.saved.shuffle = on;
        self.bag.clear();
        self.played.clear();
    }

    pub fn first(&self) -> Option<String> {
        self.playable().next().cloned()
    }

    // The track a plain Play starts with, when nothing was played before.
    pub fn opening(&mut self) -> Option<String> {
        if self.saved.shuffle {
            self.peek(None)
        } else {
            self.first()
        }
    }

    pub fn peek(&mut self, current: Option<&str>) -> Option<String> {
        if !self.saved.shuffle {
            let after = current.and_then(|id| self.saved.order.iter().position(|item| item == id));
            return after
                .and_then(|index| {
                    self.saved.order[index + 1..]
                        .iter()
                        .find(|id| self.is_playable(id))
                        .cloned()
                })
                .or_else(|| self.first());
        }
        while let Some(id) = self.bag.last() {
            if self.is_playable(id) {
                return Some(id.clone());
            }
            self.bag.pop();
        }
        let mut ids: Vec<String> = self.playable().cloned().collect();
        self.random.mix(&mut ids);
        if ids.len() > 1 && ids.last().map(String::as_str) == current {
            let last = ids.len() - 1;
            ids.swap(0, last);
        }
        self.bag = ids;
        self.bag.last().cloned()
    }

    pub fn previous(&mut self, current: Option<&str>) -> Option<String> {
        if self.saved.shuffle {
            self.played.pop();
            while let Some(id) = self.played.pop() {
                if self.is_playable(&id) {
                    return Some(id);
                }
            }
            return match current {
                Some(id) => Some(id.to_owned()),
                None => self.peek(None),
            };
        }
        let before = current.and_then(|id| self.saved.order.iter().position(|item| item == id));
        before
            .and_then(|index| {
                self.saved.order[..index]
                    .iter()
                    .rfind(|id| self.is_playable(id))
                    .cloned()
            })
            .or_else(|| self.playable().next_back().cloned())
    }

    pub fn started(&mut self, id: &str) {
        self.saved.last = Some(id.to_owned());
        if !self.saved.shuffle {
            return;
        }
        if self.bag.is_empty() {
            self.peek(None);
        }
        self.bag.retain(|waiting| waiting != id);
        self.played.push(id.to_owned());
    }
}

pub fn file_id(relative: &str) -> String {
    format!("file:{relative}")
}

pub fn file_of(id: &str) -> Option<&str> {
    id.strip_prefix("file:")
}

fn is_file(id: &str) -> bool {
    file_of(id).is_some()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn track(id: &str) -> Track {
        Track {
            id: id.to_owned(),
            title: id.to_owned(),
            artist: None,
            seconds: Some(60.0),
            is_default: !is_file(id),
            source: None,
            license: None,
        }
    }

    fn tracks(ids: &[&str]) -> Vec<Track> {
        ids.iter().map(|id| track(id)).collect()
    }

    fn playlist(defaults: &[&str], files: &[&str]) -> Playlist {
        let mut playlist = Playlist::new(Saved::default(), tracks(defaults), 7);
        playlist.set_files(tracks(files), true);
        playlist
    }

    #[test]
    fn plays_in_order_and_starts_over() {
        let mut list = playlist(&["a", "b"], &["file:c"]);
        assert_eq!(list.opening().as_deref(), Some("a"));
        assert_eq!(list.peek(Some("b")).as_deref(), Some("file:c"));
        assert_eq!(list.peek(Some("file:c")).as_deref(), Some("a"));
        assert_eq!(list.previous(Some("a")).as_deref(), Some("file:c"));
    }

    #[test]
    fn a_new_file_goes_last_and_a_deleted_one_leaves_the_order_of_the_rest() {
        let mut list = playlist(&["a"], &["file:1", "file:2", "file:3"]);
        list.set_order(vec![
            "file:3".into(),
            "a".into(),
            "file:1".into(),
            "file:2".into(),
        ]);
        list.set_files(tracks(&["file:0", "file:2", "file:3"]), true);
        assert_eq!(list.saved.order, ["file:3", "a", "file:2", "file:0"]);
    }

    #[test]
    fn an_unplugged_drive_keeps_its_places() {
        let mut list = playlist(&["a"], &["file:1", "file:2"]);
        list.set_order(vec!["file:2".into(), "a".into(), "file:1".into()]);
        list.hide_files();
        assert_eq!(list.rows().count(), 1);
        assert_eq!(list.peek(Some("a")).as_deref(), Some("a"));
        list.set_files(tracks(&["file:1", "file:2"]), true);
        assert_eq!(list.saved.order, ["file:2", "a", "file:1"]);
    }

    #[test]
    fn an_order_with_unknown_or_missing_ids_loses_nothing() {
        let mut list = playlist(&["a", "b", "c"], &[]);
        list.set_order(vec!["c".into(), "x".into(), "c".into()]);
        assert_eq!(list.saved.order, ["c", "a", "b"]);
    }

    #[test]
    fn a_new_default_track_joins_the_other_defaults() {
        let saved = Saved {
            order: vec!["gone".into(), "b".into(), "a".into(), "file:1".into()],
            ..Saved::default()
        };
        let list = Playlist::new(saved, tracks(&["a", "b", "c"]), 7);
        assert_eq!(list.saved.order, ["b", "a", "c", "file:1"]);
    }

    #[test]
    fn tracks_that_are_off_are_skipped() {
        let mut list = playlist(&["a", "b", "c"], &["file:1"]);
        list.set_on("b", false);
        assert_eq!(list.peek(Some("a")).as_deref(), Some("c"));
        list.set_defaults_on(false);
        assert_eq!(list.peek(Some("a")).as_deref(), Some("file:1"));
        list.set_on("file:1", false);
        assert_eq!(list.peek(Some("a")), None);
        assert_eq!(list.playable_count(), 0);
    }

    #[test]
    fn shuffle_plays_every_track_once_before_any_repeats() {
        let ids = ["a", "b", "c", "d", "e", "f"];
        let mut list = playlist(&ids, &[]);
        let order = list.saved.order.clone();
        list.set_shuffle(true);
        let mut current: Option<String> = None;
        for _ in 0..5 {
            let mut round = BTreeSet::new();
            for _ in 0..ids.len() {
                let next = list.peek(current.as_deref()).unwrap();
                assert_ne!(Some(&next), current.as_ref());
                list.started(&next);
                round.insert(next.clone());
                current = Some(next);
            }
            assert_eq!(round.len(), ids.len());
        }
        assert_eq!(list.saved.order, order);
    }

    #[test]
    fn a_track_picked_by_hand_does_not_come_again_in_the_same_round() {
        let mut list = playlist(&["a", "b", "c"], &[]);
        list.set_shuffle(true);
        list.started("b");
        let mut heard = Vec::new();
        for _ in 0..2 {
            let next = list.peek(None).unwrap();
            list.started(&next);
            heard.push(next);
        }
        assert!(!heard.contains(&"b".to_owned()));
    }

    #[test]
    fn previous_in_shuffle_goes_back_the_way_it_came() {
        let mut list = playlist(&["a", "b", "c"], &[]);
        list.set_shuffle(true);
        for id in ["c", "a", "b"] {
            list.started(id);
        }
        assert_eq!(list.previous(Some("b")).as_deref(), Some("a"));
    }

    #[test]
    fn reset_puts_defaults_first_then_files_by_name() {
        let mut list = playlist(&["a", "b"], &["file:Zoo", "file:apple"]);
        list.set_order(vec!["file:Zoo".into(), "b".into()]);
        list.reset_order(&tracks(&["a", "b"]));
        assert_eq!(list.saved.order, ["a", "b", "file:apple", "file:Zoo"]);
    }

    #[test]
    fn files_that_could_not_be_listed_keep_their_place_and_their_switch() {
        let mut list = playlist(&[], &["file:1", "file:2", "file:3"]);
        list.set_order(vec!["file:3".into(), "file:1".into(), "file:2".into()]);
        list.set_on("file:1", false);
        list.set_files(tracks(&["file:2"]), false);
        assert_eq!(list.rows().count(), 1);
        list.set_files(tracks(&["file:1", "file:2", "file:3"]), true);
        assert_eq!(list.saved.order, ["file:3", "file:1", "file:2"]);
        assert!(!list.is_on("file:1"));
    }

    #[test]
    fn previous_before_anything_played_picks_a_shuffled_track() {
        let mut list = playlist(&["a", "b"], &[]);
        list.set_shuffle(true);
        assert!(list.previous(None).is_some());
    }
}
