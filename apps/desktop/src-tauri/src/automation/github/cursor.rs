use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

use super::events::{millis, same_repo};

// After sleep the poller catches up from its cursor, at most a day back.
pub const CATCH_UP_MS: i64 = 24 * 60 * 60 * 1000;
const SEEN_KEPT_MS: i64 = 2 * CATCH_UP_MS;

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct EndpointCursor {
    pub since: Option<String>,
    pub etag: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RepoCursor {
    // When this repository was first read: nothing that happened before it is handled.
    pub started_at: i64,
    pub endpoints: BTreeMap<String, EndpointCursor>,
    // Happening key → when it happened (Unix ms).
    pub seen: BTreeMap<String, i64>,
}

impl RepoCursor {
    pub fn floor(&self, now: i64) -> i64 {
        self.started_at.max(now - CATCH_UP_MS)
    }

    pub fn is_new(&self, key: &str, at: i64, now: i64) -> bool {
        at >= self.floor(now) && !self.seen.contains_key(key)
    }

    pub fn mark(&mut self, key: &str, at: i64) {
        self.seen.insert(key.to_string(), at);
    }

    pub fn prune(&mut self, now: i64) {
        self.seen.retain(|_, at| *at >= now - SEEN_KEPT_MS);
    }

    // `since` never reaches back past the floor, so a long sleep reads only the last day.
    pub fn since(&self, endpoint: &str, now: i64) -> String {
        let floor = self.floor(now);
        let saved = self
            .endpoints
            .get(endpoint)
            .and_then(|cursor| cursor.since.as_deref())
            .and_then(|since| millis(since).map(|at| (at, since)));
        match saved {
            Some((at, since)) if at >= floor => since.to_string(),
            _ => iso(floor),
        }
    }

    pub fn etag(&self, endpoint: &str) -> Option<&str> {
        self.endpoints.get(endpoint)?.etag.as_deref()
    }

    pub fn advance(&mut self, endpoint: &str, newest: Option<String>, etag: Option<String>) {
        let cursor = self.endpoints.entry(endpoint.to_string()).or_default();
        if newest.is_some() {
            cursor.since = newest;
        }
        cursor.etag = etag;
    }
}

pub fn iso(millis: i64) -> String {
    chrono::DateTime::from_timestamp_millis(millis)
        .unwrap_or_default()
        .format("%Y-%m-%dT%H:%M:%SZ")
        .to_string()
}

pub fn cursor_of<'a>(
    repos: &'a mut BTreeMap<String, RepoCursor>,
    repo: &str,
    now: i64,
) -> &'a mut RepoCursor {
    let key = repos
        .keys()
        .find(|known| same_repo(known, repo))
        .cloned()
        .unwrap_or_else(|| repo.to_string());
    repos.entry(key).or_insert_with(|| RepoCursor {
        started_at: now,
        ..RepoCursor::default()
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    const HOUR: i64 = 60 * 60 * 1000;

    #[test]
    fn a_new_repository_starts_from_now_and_catch_up_stops_at_a_day() {
        let now = 100 * CATCH_UP_MS;
        let mut repos = BTreeMap::new();
        let cursor = cursor_of(&mut repos, "rs/cors", now);
        assert_eq!(cursor.since("comments", now), iso(now));
        assert!(!cursor.is_new("c:1", now - 1, now));
        assert!(cursor.is_new("c:1", now, now));
        let later = now + 3 * CATCH_UP_MS;
        assert_eq!(cursor.floor(later), later - CATCH_UP_MS);
        cursor.advance("comments", Some(iso(now + HOUR)), Some("W/\"a\"".into()));
        assert_eq!(cursor.since("comments", later), iso(later - CATCH_UP_MS));
        assert_eq!(cursor.since("comments", now + 2 * HOUR), iso(now + HOUR));
        assert_eq!(cursor.etag("comments"), Some("W/\"a\""));
        cursor.advance("comments", None, Some("W/\"b\"".into()));
        assert_eq!(cursor.since("comments", now + 2 * HOUR), iso(now + HOUR));
        assert_eq!(cursor.etag("comments"), Some("W/\"b\""));
        assert_eq!(cursor_of(&mut repos, "RS/Cors", now + 5).started_at, now);
        assert_eq!(repos.len(), 1);
    }

    #[test]
    fn a_happening_is_handled_once_and_old_keys_are_pruned() {
        let now = 10 * CATCH_UP_MS;
        let mut cursor = RepoCursor {
            started_at: now - HOUR,
            ..RepoCursor::default()
        };
        assert!(cursor.is_new("c:1", now - 10, now));
        cursor.mark("c:1", now - 10);
        assert!(!cursor.is_new("c:1", now - 10, now));
        cursor.mark("c:0", now - 3 * CATCH_UP_MS);
        cursor.prune(now);
        assert!(cursor.seen.contains_key("c:1"));
        assert!(!cursor.seen.contains_key("c:0"));
    }
}
