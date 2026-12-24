use std::path::Path;

use serde_json::{Map, Value};

use crate::error::{AppError, AppResult};
use crate::workspace::fs::write_atomic;

pub const FILE: &str = "storage.json";

const MAX_BYTES: usize = 5 * 1024 * 1024;
const MAX_KEY_CHARS: usize = 200;

fn read(file: &Path) -> AppResult<Map<String, Value>> {
    match std::fs::read(file) {
        Ok(bytes) => serde_json::from_slice(&bytes)
            .map_err(|_| AppError::msg("The plugin’s stored data cannot be read.")),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(Map::new()),
        Err(error) => Err(error.into()),
    }
}

fn write(file: &Path, values: &Map<String, Value>) -> AppResult<()> {
    let bytes = serde_json::to_vec(values)?;
    if bytes.len() > MAX_BYTES {
        return Err(AppError::msg("A plugin can store at most 5 MB."));
    }
    if let Some(parent) = file.parent() {
        std::fs::create_dir_all(parent)?;
    }
    write_atomic(file, &bytes)
}

fn checked(key: &str) -> AppResult<&str> {
    if key.is_empty() || key.chars().count() > MAX_KEY_CHARS {
        return Err(AppError::msg(format!(
            "A storage key has 1 to {MAX_KEY_CHARS} characters."
        )));
    }
    Ok(key)
}

pub fn get(file: &Path, key: &str) -> AppResult<Value> {
    Ok(read(file)?.remove(checked(key)?).unwrap_or(Value::Null))
}

pub fn set(file: &Path, key: &str, value: Value) -> AppResult<()> {
    let mut values = read(file)?;
    values.insert(checked(key)?.to_owned(), value);
    write(file, &values)
}

pub fn delete(file: &Path, key: &str) -> AppResult<()> {
    let mut values = read(file)?;
    if values.shift_remove(checked(key)?).is_some() {
        write(file, &values)?;
    }
    Ok(())
}

pub fn keys(file: &Path) -> AppResult<Vec<String>> {
    Ok(read(file)?.keys().cloned().collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn values_are_kept_up_to_the_limit() {
        let temp = tempfile::tempdir().unwrap();
        let file = temp.path().join("one").join(FILE);
        assert_eq!(get(&file, "a").unwrap(), Value::Null);
        set(&file, "a", serde_json::json!({ "n": 1 })).unwrap();
        set(&file, "b", Value::Bool(true)).unwrap();
        assert_eq!(get(&file, "a").unwrap()["n"], 1);
        assert_eq!(keys(&file).unwrap(), ["a", "b"]);
        assert!(set(&file, "big", "x".repeat(MAX_BYTES).into()).is_err());
        assert_eq!(keys(&file).unwrap(), ["a", "b"]);
        delete(&file, "a").unwrap();
        delete(&file, "missing").unwrap();
        assert_eq!(keys(&file).unwrap(), ["b"]);
        assert!(set(&file, "", Value::Null).is_err());
    }
}
