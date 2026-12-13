use std::hash::{Hash, Hasher};
use std::path::{Path, PathBuf};

use serde_json::{Value, json};

use crate::error::{AppError, AppResult, blocking};
use crate::plugins::catalog::{Install, Plugin, Tool};
use crate::plugins::probe::{self, Found, Locator};
use crate::plugins::schemas;

use super::resolve;

pub struct Launch {
    pub program: PathBuf,
    pub args: Vec<String>,
    pub env: Vec<(&'static str, String)>,
    pub path: PathBuf,
    pub version: Option<String>,
    pub initialization_options: Value,
    // Sent with `workspace/didChangeConfiguration` and used to answer `workspace/configuration`.
    pub settings: Value,
}

pub enum Plan {
    Ready(Box<Launch>),
    NoNode,
}

// Language servers and linters that speak LSP over stdio, besides the TypeScript server, which has its own start.
pub const SERVERS: &[&str] = &[
    "eslint",
    "pyright",
    "ruff",
    "gopls",
    "rust-analyzer",
    "jdtls",
    "kotlin-lsp",
    "clangd",
    "csharp-ls",
    "sourcekit-lsp",
    "ruby-lsp",
    "intelephense",
    "bash-language-server",
    "vscode-html-language-server",
    "vscode-css-language-server",
    "vscode-json-language-server",
    "yaml-language-server",
    "dart-analysis-server",
    "lua-language-server",
    "expert",
    "zls",
    "metals",
    "hls",
    "sqls",
    "taplo",
    "marksman",
    "terraform-ls",
    "dockerfile-language-server",
];

// Servers that run from another tool's download, as `(server, tool)`; the server's script sits beside the tool's.
const SHARED: &[(&str, &str)] = &[
    ("vscode-html-language-server", "vscode-langservers"),
    ("vscode-css-language-server", "vscode-langservers"),
];

pub fn tool_of(plugin: &'static Plugin, server: &str) -> Option<&'static Tool> {
    let tool = SHARED
        .iter()
        .find(|(name, _)| *name == server)
        .map_or(server, |(_, tool)| *tool);
    plugin.tool(tool)
}

fn args_for(server: &str) -> &'static [&'static str] {
    match server {
        "pyright"
        | "intelephense"
        | "eslint"
        | "kotlin-lsp"
        | "vscode-html-language-server"
        | "vscode-css-language-server"
        | "vscode-json-language-server"
        | "yaml-language-server"
        | "expert"
        | "dockerfile-language-server" => &["--stdio"],
        "bash-language-server" => &["start"],
        "dart-analysis-server" => &["language-server", "--protocol=lsp"],
        "hls" => &["--lsp"],
        "taplo" => &["lsp", "stdio"],
        "marksman" => &["server"],
        "terraform-ls" => &["serve"],
        "ruff" => &["server"],
        "clangd" => &["--clang-tidy", "--background-index"],
        _ => &[],
    }
}

fn located(
    locator: &Locator,
    plugin: &Plugin,
    tool: &Tool,
) -> AppResult<(PathBuf, Option<String>)> {
    match locator.locate(plugin, tool) {
        Found::Managed { path, version, .. } => Ok((PathBuf::from(path), Some(version))),
        Found::System { path, .. } => Ok((PathBuf::from(path), None)),
        Found::Bundled | Found::Missing => Err(AppError::msg(format!(
            "{} is not installed. Install it from the {} plugin on the Plugins page.",
            tool.name, plugin.name
        ))),
    }
}

// One JDT LS workspace per project, so two projects never share build state.
fn workspace_name(root: &Path) -> String {
    let mut hasher = std::collections::hash_map::DefaultHasher::new();
    root.hash(&mut hasher);
    format!("{:016x}", hasher.finish())
}

async fn jdtls(
    config: PathBuf,
    version: Option<String>,
    root: &Path,
    plugin_dir: &Path,
) -> AppResult<Plan> {
    let home = config
        .parent()
        .and_then(Path::parent)
        .ok_or_else(|| AppError::msg("The Eclipse language server folder is incomplete."))?;
    let launcher = std::fs::read_dir(home.join("plugins"))?
        .filter_map(Result::ok)
        .map(|entry| entry.path())
        .find(|path| {
            path.file_name()
                .and_then(|name| name.to_str())
                .is_some_and(|name| {
                    name.starts_with("org.eclipse.equinox.launcher_") && name.ends_with(".jar")
                })
        })
        .ok_or_else(|| {
            AppError::msg("The Eclipse language server has no launcher. Reinstall the Java plugin.")
        })?;
    let (java, _) = probe::find_java(21).await.ok_or_else(|| {
        AppError::msg("The Eclipse language server needs Java 21 or newer, which was not found.")
    })?;
    let data = plugin_dir.join("workspaces").join(workspace_name(root));
    std::fs::create_dir_all(&data)?;
    let path = |path: &Path| path.to_string_lossy().into_owned();
    let mut args: Vec<String> = [
        "-Declipse.application=org.eclipse.jdt.ls.core.id1",
        "-Dosgi.bundles.defaultStartLevel=4",
        "-Declipse.product=org.eclipse.jdt.ls.core.product",
        "-Xmx1G",
        "--add-modules=ALL-SYSTEM",
        "--add-opens",
        "java.base/java.util=ALL-UNNAMED",
        "--add-opens",
        "java.base/java.lang=ALL-UNNAMED",
        "-jar",
    ]
    .map(String::from)
    .to_vec();
    args.extend([
        path(&launcher),
        "-configuration".into(),
        path(&home.join("config_mac")),
        "-data".into(),
        path(&data),
    ]);
    Ok(Plan::Ready(Box::new(Launch {
        program: java,
        args,
        env: Vec::new(),
        path: home.to_path_buf(),
        version,
        initialization_options: Value::Null,
        settings: Value::Null,
    })))
}

// Formatting stays with Prettier, and schemas load from Mood Code's own folder only, never over the network.
async fn configuration(server: &str, plugins: &Path) -> AppResult<(Value, Value)> {
    let schemas = || {
        let plugins = plugins.to_path_buf();
        blocking(move || schemas::ensure(&plugins))
    };
    Ok(match server {
        "vscode-html-language-server" => (
            json!({ "provideFormatter": false, "embeddedLanguages": { "css": true, "javascript": true } }),
            json!({
                "html": { "validate": { "scripts": true, "styles": true }, "format": { "enable": false } },
                "css": { "validate": true },
                "javascript": { "validate": { "enable": true } },
            }),
        ),
        "vscode-css-language-server" => (
            json!({ "provideFormatter": false }),
            json!({
                "css": { "validate": true },
                "scss": { "validate": true },
                "less": { "validate": true },
            }),
        ),
        "vscode-json-language-server" => (
            json!({ "provideFormatter": false, "handledSchemaProtocols": ["file"] }),
            schemas::json_settings(&schemas().await?),
        ),
        "yaml-language-server" => (Value::Null, schemas::yaml_settings(&schemas().await?)),
        _ => (Value::Null, Value::Null),
    })
}

pub async fn plan(
    locator: &Locator,
    plugin: &'static Plugin,
    server: &str,
    root: &Path,
) -> AppResult<Plan> {
    let tool = tool_of(plugin, server)
        .filter(|_| SERVERS.contains(&server))
        .ok_or_else(|| AppError::msg(format!("{server} is not a language server.")))?;
    let (mut path, version) = located(locator, plugin, tool)?;
    if tool.id != server {
        path.set_file_name(server);
    }
    if tool.id == "jdtls" {
        return jdtls(path, version, root, &locator.plugins.join(plugin.id)).await;
    }
    let mut env = Vec::new();
    if tool.id == "bash-language-server"
        && let Some(shellcheck) = plugin.tool("shellcheck")
        && let Ok((shellcheck, _)) = located(locator, plugin, shellcheck)
    {
        env.push(("SHELLCHECK_PATH", shellcheck.to_string_lossy().into_owned()));
    }
    let (initialization_options, settings) = configuration(server, &locator.plugins).await?;
    let extra = args_for(server).iter().map(|arg| (*arg).to_string());
    let (program, args) = if matches!(tool.install, Install::Npm { .. }) {
        let Some(node) = resolve::find_node() else {
            return Ok(Plan::NoNode);
        };
        let args = std::iter::once(path.to_string_lossy().into_owned())
            .chain(extra)
            .collect();
        (node, args)
    } else {
        (path.clone(), extra.collect())
    };
    Ok(Plan::Ready(Box::new(Launch {
        program,
        args,
        env,
        path,
        version,
        initialization_options,
        settings,
    })))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::plugins::catalog::{CATALOG, Role};

    #[test]
    fn every_server_is_an_installable_language_server_or_linter() {
        for id in SERVERS {
            let owner = CATALOG
                .iter()
                .find(|plugin| tool_of(plugin, id).is_some())
                .unwrap_or_else(|| panic!("{id} is not in the catalog"));
            assert!(!owner.is_planned(), "{id}");
            let tool = tool_of(owner, id).unwrap();
            assert!(
                tool.roles
                    .iter()
                    .any(|role| matches!(role, Role::LanguageServer | Role::Linter)),
                "{id}"
            );
        }
    }

    #[test]
    fn every_installable_language_has_a_server() {
        for plugin in CATALOG
            .iter()
            .filter(|plugin| !plugin.is_planned() && plugin.id != "typescript")
        {
            if plugin
                .tools
                .iter()
                .any(|tool| matches!(tool.install, Install::Planned))
            {
                continue;
            }
            let has_server = SERVERS
                .iter()
                .any(|server| tool_of(plugin, server).is_some());
            let is_icons = plugin
                .tools
                .iter()
                .all(|tool| tool.roles.contains(&Role::Icons));
            assert!(has_server || is_icons, "{}", plugin.id);
        }
    }

    #[tokio::test]
    async fn a_missing_server_says_which_plugin_installs_it() {
        let dir = tempfile::tempdir().unwrap();
        let mut locator = Locator::new(dir.path().to_path_buf());
        locator.dirs = Vec::new();
        locator.use_xcrun = false;
        let plugin = crate::plugins::catalog::plugin("go").unwrap();
        let tool = plugin.tool("gopls").unwrap();
        let Err(error) = plan(&locator, plugin, tool.id, dir.path()).await else {
            panic!("gopls was found in an empty folder");
        };
        assert!(error.to_string().contains("Go plugin"), "{error}");
    }

    #[test]
    fn workspaces_differ_per_project() {
        assert_ne!(
            workspace_name(Path::new("/a")),
            workspace_name(Path::new("/b"))
        );
        assert_eq!(
            workspace_name(Path::new("/a")),
            workspace_name(Path::new("/a"))
        );
    }

    // Downloads real servers and starts them; run with `cargo test -- --ignored lsp::servers`.
    #[tokio::test]
    #[ignore = "downloads from GitHub, PyPI, npm and HashiCorp"]
    async fn downloaded_servers_answer_initialize() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};

        let temp = tempfile::tempdir().unwrap();
        let dir = temp.path().join("plugins");
        let root = temp.path().join("project");
        std::fs::create_dir_all(&root).unwrap();
        for (plugin, tool) in [
            ("shell", "shellcheck"),
            ("shell", "bash-language-server"),
            ("cpp", "clangd"),
            ("html-css", "vscode-langservers"),
            ("json", "vscode-json-language-server"),
            ("yaml", "yaml-language-server"),
            ("lua", "stylua"),
            ("lua", "lua-language-server"),
            ("elixir", "expert"),
            ("zig", "zls"),
            ("scala", "scalafmt"),
            ("haskell", "ormolu"),
            ("sql", "sql-formatter"),
            ("sql", "sqls"),
            ("toml", "taplo"),
            ("markdown", "marksman"),
            ("terraform", "terraform-ls"),
            ("terraform", "tflint"),
            ("dockerfile", "dockerfile-language-server"),
            ("dockerfile", "hadolint"),
        ] {
            let plugin = crate::plugins::catalog::plugin(plugin).unwrap();
            crate::plugins::install_tool(&dir, plugin, plugin.tool(tool).unwrap(), |_| {})
                .await
                .unwrap();
        }
        let mut locator = Locator::new(dir);
        locator.dirs = Vec::new();
        locator.use_xcrun = false;
        for (plugin, tool) in [
            ("shell", "bash-language-server"),
            ("cpp", "clangd"),
            ("html-css", "vscode-html-language-server"),
            ("html-css", "vscode-css-language-server"),
            ("json", "vscode-json-language-server"),
            ("yaml", "yaml-language-server"),
            ("lua", "lua-language-server"),
            ("elixir", "expert"),
            ("zig", "zls"),
            ("toml", "taplo"),
            ("markdown", "marksman"),
            ("terraform", "terraform-ls"),
            ("dockerfile", "dockerfile-language-server"),
        ] {
            let plugin = crate::plugins::catalog::plugin(plugin).unwrap();
            let Plan::Ready(launch) = plan(&locator, plugin, tool, &root).await.unwrap() else {
                panic!("no Node.js for {tool}");
            };
            if tool == "bash-language-server" {
                assert!(launch.env.iter().any(|(key, _)| *key == "SHELLCHECK_PATH"));
            }
            let mut child = tokio::process::Command::new(&launch.program)
                .args(&launch.args)
                .envs(launch.env.iter().map(|(key, value)| (*key, value)))
                .current_dir(&root)
                .stdin(std::process::Stdio::piped())
                .stdout(std::process::Stdio::piped())
                .stderr(std::process::Stdio::null())
                .kill_on_drop(true)
                .spawn()
                .unwrap();
            let request = serde_json::json!({
                "jsonrpc": "2.0", "id": 1, "method": "initialize",
                "params": { "processId": null, "rootUri": null, "capabilities": {} }
            });
            let mut stdin = child.stdin.take().unwrap();
            stdin
                .write_all(&super::super::framing::encode(&request.to_string()))
                .await
                .unwrap();
            stdin.flush().await.unwrap();
            let mut stdout = child.stdout.take().unwrap();
            let mut reader = super::super::framing::FrameReader::default();
            let mut chunk = vec![0u8; 64 * 1024];
            let body = tokio::time::timeout(std::time::Duration::from_secs(30), async {
                loop {
                    let read = stdout.read(&mut chunk).await.unwrap();
                    assert!(read > 0, "{tool} closed its output");
                    reader.push(&chunk[..read]);
                    while let Some(body) = reader.next_frame().unwrap() {
                        if body.contains("\"capabilities\"") {
                            return body;
                        }
                    }
                }
            })
            .await
            .unwrap_or_else(|_| panic!("{tool} did not answer initialize"));
            assert!(body.contains("\"id\":1"), "{tool}: {body}");
        }
    }
}
