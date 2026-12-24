use std::collections::BTreeMap;
use std::path::Path;

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};

use crate::error::{AppError, AppResult};

use super::files::{parse_json, parse_toml, strip_jsonc};
use super::registry::{Format, McpDialect};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Transport {
    Stdio,
    Http,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpServer {
    pub name: String,
    pub transport: Transport,
    pub command: Option<String>,
    #[serde(default)]
    pub args: Vec<String>,
    pub url: Option<String>,
    #[serde(default)]
    pub env: BTreeMap<String, String>,
    #[serde(default)]
    pub headers: BTreeMap<String, String>,
}

fn key_path(dialect: McpDialect) -> &'static [&'static str] {
    match dialect {
        McpDialect::Opencode => &["mcp"],
        McpDialect::Openclaw => &["mcp", "servers"],
        McpDialect::Codex | McpDialect::Hermes => &["mcp_servers"],
        _ => &["mcpServers"],
    }
}

fn strings(value: Option<&Value>) -> BTreeMap<String, String> {
    value
        .and_then(Value::as_object)
        .into_iter()
        .flatten()
        .map(|(key, value)| {
            let text = value
                .as_str()
                .map_or_else(|| value.to_string(), str::to_owned);
            (key.clone(), text)
        })
        .collect()
}

fn string_list(value: Option<&Value>) -> Vec<String> {
    value
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|item| item.as_str().map(str::to_owned))
        .collect()
}

pub fn from_entry(dialect: McpDialect, name: &str, entry: &Value) -> McpServer {
    let text = |key: &str| entry.get(key).and_then(Value::as_str).map(str::to_owned);
    let (command, args) = match entry.get("command") {
        Some(Value::Array(parts)) => {
            let mut parts = string_list(Some(&Value::Array(parts.clone()))).into_iter();
            (parts.next(), parts.collect())
        }
        _ => (text("command"), string_list(entry.get("args"))),
    };
    let url = text("url")
        .or_else(|| text("httpUrl"))
        .or_else(|| text("serverUrl"));
    let env_key = if dialect == McpDialect::Opencode {
        "environment"
    } else {
        "env"
    };
    let header_key = if dialect == McpDialect::Codex {
        "http_headers"
    } else {
        "headers"
    };
    McpServer {
        name: name.to_owned(),
        transport: if url.is_some() && command.is_none() {
            Transport::Http
        } else {
            Transport::Stdio
        },
        command,
        args,
        url,
        env: strings(entry.get(env_key)),
        headers: strings(entry.get(header_key)),
    }
}

fn put_map(target: &mut Map<String, Value>, key: &str, values: &BTreeMap<String, String>) {
    if !values.is_empty() {
        target.insert(key.to_owned(), json!(values));
    }
}

pub fn to_entry(dialect: McpDialect, server: &McpServer) -> Value {
    let mut entry = Map::new();
    let is_http = server.transport == Transport::Http;
    let url = server.url.clone().unwrap_or_default();
    let command = server.command.clone().unwrap_or_default();
    match dialect {
        McpDialect::Opencode => {
            if is_http {
                entry.insert("type".into(), json!("remote"));
                entry.insert("url".into(), json!(url));
                put_map(&mut entry, "headers", &server.headers);
            } else {
                let mut parts = vec![command];
                parts.extend(server.args.iter().cloned());
                entry.insert("type".into(), json!("local"));
                entry.insert("command".into(), json!(parts));
                put_map(&mut entry, "environment", &server.env);
            }
            entry.insert("enabled".into(), json!(true));
        }
        _ if is_http => {
            match dialect {
                McpDialect::Claude => {
                    entry.insert("type".into(), json!("http"));
                }
                McpDialect::Copilot => {
                    entry.insert("type".into(), json!("http"));
                }
                McpDialect::Openclaw => {
                    entry.insert("transport".into(), json!("streamable-http"));
                }
                _ => {}
            }
            let url_key = match dialect {
                McpDialect::Gemini => "httpUrl",
                McpDialect::Antigravity => "serverUrl",
                _ => "url",
            };
            entry.insert(url_key.into(), json!(url));
            let header_key = if dialect == McpDialect::Codex {
                "http_headers"
            } else {
                "headers"
            };
            put_map(&mut entry, header_key, &server.headers);
        }
        _ => {
            match dialect {
                McpDialect::Claude => {
                    entry.insert("type".into(), json!("stdio"));
                }
                McpDialect::Copilot => {
                    entry.insert("type".into(), json!("local"));
                }
                _ => {}
            }
            entry.insert("command".into(), json!(command));
            entry.insert("args".into(), json!(server.args));
            put_map(&mut entry, "env", &server.env);
        }
    }
    if dialect == McpDialect::Copilot {
        entry.insert("tools".into(), json!(["*"]));
    }
    Value::Object(entry)
}

fn document(format: Format, text: &str) -> AppResult<Value> {
    let parsed = match format {
        Format::Toml => toml::from_str::<Value>(text).map_err(|error| error.message().to_owned()),
        Format::Yaml => {
            if text.trim().is_empty() {
                Ok(Value::Null)
            } else {
                yaml_serde::from_str::<Value>(text).map_err(|error| error.to_string())
            }
        }
        _ => parse_json(format, text).map_err(|error| error.message),
    };
    parsed.map_err(|reason| AppError::msg(format!("Could not read the MCP servers: {reason}")))
}

pub fn list(text: &str, format: Format, dialect: McpDialect) -> AppResult<Vec<McpServer>> {
    let doc = document(format, text)?;
    let mut node = &doc;
    for key in key_path(dialect) {
        match node.get(key) {
            Some(next) => node = next,
            None => return Ok(Vec::new()),
        }
    }
    Ok(node
        .as_object()
        .into_iter()
        .flatten()
        .map(|(name, entry)| from_entry(dialect, name, entry))
        .collect())
}

pub fn list_file(path: &Path, format: Format, dialect: McpDialect) -> AppResult<Vec<McpServer>> {
    match crate::system::guarded::read_to_string(path) {
        Ok(text) => list(&text, format, dialect),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(Vec::new()),
        Err(error) => Err(error.into()),
    }
}

fn toml_value(value: &Value) -> toml_edit::Value {
    match value {
        Value::Bool(flag) => (*flag).into(),
        Value::Number(number) => number
            .as_i64()
            .map_or_else(|| number.as_f64().unwrap_or_default().into(), Into::into),
        Value::Array(items) => {
            let array: toml_edit::Array = items.iter().map(toml_value).collect();
            toml_edit::Value::Array(array)
        }
        Value::Object(map) => {
            let mut table = toml_edit::InlineTable::new();
            for (key, item) in map {
                table.insert(key, toml_value(item));
            }
            toml_edit::Value::InlineTable(table)
        }
        Value::String(text) => text.as_str().into(),
        Value::Null => "".into(),
    }
}

fn insert_toml(text: &str, dialect: McpDialect, server: &McpServer) -> AppResult<String> {
    let mut doc = parse_toml(text).map_err(|error| AppError::msg(error.message))?;
    let [key] = key_path(dialect) else {
        return Err(AppError::msg("Unsupported MCP location."));
    };
    let servers = doc
        .entry(key)
        .or_insert_with(|| {
            let mut table = toml_edit::Table::new();
            table.set_implicit(true);
            toml_edit::Item::Table(table)
        })
        .as_table_mut()
        .ok_or_else(|| AppError::msg(format!("{key} is not a table.")))?;
    if servers.contains_key(&server.name) {
        return Err(AppError::msg(format!("{} is already there.", server.name)));
    }
    let mut table = toml_edit::Table::new();
    if let Value::Object(entry) = to_entry(dialect, server) {
        for (field, value) in &entry {
            table.insert(field, toml_edit::Item::Value(toml_value(value)));
        }
    }
    servers.insert(&server.name, toml_edit::Item::Table(table));
    Ok(doc.to_string())
}

fn insert_json(
    text: &str,
    format: Format,
    dialect: McpDialect,
    server: &McpServer,
) -> AppResult<String> {
    if format == Format::Jsonc && strip_jsonc(text) != text {
        return Err(AppError::msg(
            "It has comments, which a rewrite would lose. Add the server by hand.",
        ));
    }
    let mut doc = parse_json(format, text).map_err(|error| AppError::msg(error.message))?;
    let mut node = &mut doc;
    for key in key_path(dialect) {
        let object = node
            .as_object_mut()
            .ok_or_else(|| AppError::msg(format!("{key} is not an object.")))?;
        node = object
            .entry((*key).to_owned())
            .or_insert_with(|| Value::Object(Map::new()));
    }
    let servers = node
        .as_object_mut()
        .ok_or_else(|| AppError::msg("The MCP servers are not an object."))?;
    if servers.contains_key(&server.name) {
        return Err(AppError::msg(format!("{} is already there.", server.name)));
    }
    servers.insert(server.name.clone(), to_entry(dialect, server));
    let mut out = serde_json::to_string_pretty(&doc)?;
    if text.ends_with('\n') || text.trim().is_empty() {
        out.push('\n');
    }
    Ok(out)
}

pub fn insert(
    text: &str,
    format: Format,
    dialect: McpDialect,
    server: &McpServer,
) -> AppResult<String> {
    if !dialect.writable() {
        return Err(AppError::msg("Agent Hub cannot write this format yet."));
    }
    match format {
        Format::Toml => insert_toml(text, dialect, server),
        Format::Json | Format::Jsonc => insert_json(text, format, dialect, server),
        _ => Err(AppError::msg("Agent Hub cannot write this format yet.")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn stdio() -> McpServer {
        McpServer {
            name: "playwright".into(),
            transport: Transport::Stdio,
            command: Some("npx".into()),
            args: vec!["@playwright/mcp@latest".into()],
            url: None,
            env: BTreeMap::from([("DEBUG".into(), "1".into())]),
            headers: BTreeMap::new(),
        }
    }

    fn http() -> McpServer {
        McpServer {
            name: "context7".into(),
            transport: Transport::Http,
            command: None,
            args: Vec::new(),
            url: Some("https://mcp.context7.com/mcp".into()),
            env: BTreeMap::new(),
            headers: BTreeMap::new(),
        }
    }

    #[test]
    fn every_writable_dialect_reads_back_what_it_writes() {
        let dialects = [
            (McpDialect::Claude, Format::Json),
            (McpDialect::Cursor, Format::Json),
            (McpDialect::Gemini, Format::Json),
            (McpDialect::Antigravity, Format::Json),
            (McpDialect::Copilot, Format::Json),
            (McpDialect::Opencode, Format::Jsonc),
            (McpDialect::Codex, Format::Toml),
        ];
        for (dialect, format) in dialects {
            for server in [stdio(), http()] {
                let text = insert("", format, dialect, &server).unwrap();
                let listed = list(&text, format, dialect).unwrap();
                assert_eq!(listed, vec![server.clone()], "{dialect:?}");
            }
        }
    }

    #[test]
    fn codex_keeps_its_comments_and_other_tables() {
        let text = "# my settings\nmodel = \"gpt\"\n\n[mcp_servers.old]\ncommand = \"old\"\n";
        let out = insert(text, Format::Toml, McpDialect::Codex, &stdio()).unwrap();
        assert!(out.starts_with("# my settings\nmodel = \"gpt\"\n"));
        assert!(out.contains("[mcp_servers.playwright]"));
        assert_eq!(
            list(&out, Format::Toml, McpDialect::Codex).unwrap().len(),
            2
        );
    }

    #[test]
    fn json_keeps_key_order_and_refuses_a_duplicate() {
        let text = "{\n  \"zeta\": 1,\n  \"alpha\": 2\n}\n";
        let out = insert(text, Format::Json, McpDialect::Cursor, &stdio()).unwrap();
        assert!(out.find("zeta").unwrap() < out.find("alpha").unwrap());
        assert!(out.ends_with("}\n"));
        assert!(insert(&out, Format::Json, McpDialect::Cursor, &stdio()).is_err());
    }

    #[test]
    fn jsonc_with_comments_and_read_only_formats_are_refused() {
        let commented = "{\n  // keep\n  \"mcp\": {}\n}";
        assert!(insert(commented, Format::Jsonc, McpDialect::Opencode, &stdio()).is_err());
        assert!(insert("{}", Format::Json5, McpDialect::Openclaw, &stdio()).is_err());
        assert!(insert("", Format::Yaml, McpDialect::Hermes, &stdio()).is_err());
    }

    #[test]
    fn hermes_and_openclaw_servers_are_listed() {
        let yaml = "mcp_servers:\n  fetch:\n    command: uvx\n    args: [mcp-server-fetch]\n";
        let servers = list(yaml, Format::Yaml, McpDialect::Hermes).unwrap();
        assert_eq!(servers[0].command.as_deref(), Some("uvx"));
        let json = "{\"mcp\": {\"servers\": {\"remote\": {\"url\": \"https://x\", \"transport\": \"sse\"}}}}";
        let servers = list(json, Format::Json5, McpDialect::Openclaw).unwrap();
        assert_eq!(servers[0].transport, Transport::Http);
    }
}
