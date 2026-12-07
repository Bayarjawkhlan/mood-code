use std::collections::BTreeMap;

use serde::Serialize;
use tauri::State;
use tokio::sync::OnceCell;

use crate::error::{AppResult, blocking};

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FontFamily {
    family: String,
    monospace: bool,
}

#[derive(Default)]
pub struct Fonts(OnceCell<Vec<FontFamily>>);

// Names starting with a dot are macOS system faces that apps cannot ask for by name.
fn families<'a>(faces: impl Iterator<Item = (&'a str, bool)>) -> Vec<FontFamily> {
    let mut seen: BTreeMap<String, FontFamily> = BTreeMap::new();
    for (family, monospace) in faces {
        let family = family.trim();
        if family.is_empty() || family.starts_with('.') {
            continue;
        }
        let entry = seen
            .entry(family.to_lowercase())
            .or_insert_with(|| FontFamily {
                family: family.to_owned(),
                monospace: false,
            });
        entry.monospace |= monospace;
    }
    seen.into_values().collect()
}

fn scan() -> Vec<FontFamily> {
    let mut db = fontdb::Database::new();
    db.load_system_fonts();
    families(db.faces().filter_map(|face| {
        let (family, _) = face.families.first()?;
        Some((family.as_str(), face.monospaced))
    }))
}

#[tauri::command]
pub async fn fonts_list(fonts: State<'_, Fonts>) -> AppResult<Vec<FontFamily>> {
    fonts
        .0
        .get_or_try_init(|| blocking(|| Ok(scan())))
        .await
        .cloned()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn families_merge_faces_case_insensitively_and_skip_hidden_ones() {
        let list = families(
            [
                ("Menlo", true),
                ("menlo", false),
                (".SF NS", false),
                ("  ", true),
                ("Avenir", false),
            ]
            .into_iter(),
        );
        assert_eq!(
            list,
            vec![
                FontFamily {
                    family: "Avenir".into(),
                    monospace: false
                },
                FontFamily {
                    family: "Menlo".into(),
                    monospace: true
                },
            ]
        );
    }
}
