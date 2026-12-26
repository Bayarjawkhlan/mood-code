pub mod catalog;
pub mod download;
pub mod folder;
pub mod icons;
pub mod migrate;
pub mod npm;
pub mod probe;
pub mod schemas;

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::Serialize;
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager, State};

use crate::app::store;
use crate::error::{AppError, AppResult, blocking};
use catalog::{CATALOG, Category, Install, Needs, Plugin, Role, Tool};
use download::DownloadProgress;
use probe::{Locator, NeedStatus, ToolStatus};

const MAX_SCANNED_FILES: usize = 20_000;

pub fn plugins_dir(app: &AppHandle) -> AppResult<PathBuf> {
    Ok(store::data_dir(app)?.join("plugins"))
}

#[derive(Serialize, Clone, Copy, Debug)]
#[serde(rename_all = "camelCase")]
pub enum Kind {
    Bundled,
    Download,
    Npm,
    Toolchain,
    System,
    Planned,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ToolInfo {
    id: &'static str,
    name: &'static str,
    roles: &'static [Role],
    kind: Kind,
    // None when there is no build for this platform.
    size: Option<u64>,
    version: Option<String>,
    needs: Option<Needs>,
    commands: &'static [&'static str],
    uninstall: Option<&'static str>,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct PluginInfo {
    id: &'static str,
    name: &'static str,
    category: Category,
    wave: u8,
    extensions: &'static [&'static str],
    file_names: &'static [&'static str],
    tools: Vec<ToolInfo>,
}

fn tool_info(tool: &Tool) -> ToolInfo {
    let (kind, size, version, commands, uninstall) = match &tool.install {
        Install::Bundled => (Kind::Bundled, Some(0), None, &[][..], None),
        Install::Download(download) => {
            let release = download.release();
            (
                Kind::Download,
                release.map(|release| release.size),
                release.map(|release| release.version.to_owned()),
                &[][..],
                None,
            )
        }
        Install::Npm { lock, .. } => {
            let lock = npm::lock(lock);
            (
                Kind::Npm,
                lock.map(npm::Lock::size),
                lock.map(|lock| lock.version.clone()),
                &[][..],
                None,
            )
        }
        Install::Toolchain {
            commands,
            uninstall,
        } => (
            Kind::Toolchain,
            Some(0),
            catalog::pinned_version(commands).map(str::to_owned),
            *commands,
            Some(*uninstall),
        ),
        Install::System => (Kind::System, Some(0), None, &[][..], None),
        Install::Planned => (Kind::Planned, None, None, &[][..], None),
    };
    ToolInfo {
        id: tool.id,
        name: tool.name,
        roles: tool.roles,
        kind,
        size,
        version,
        needs: tool.needs,
        commands,
        uninstall,
    }
}

#[tauri::command]
pub async fn plugins_catalog() -> AppResult<Vec<PluginInfo>> {
    Ok(CATALOG
        .iter()
        .map(|plugin| PluginInfo {
            id: plugin.id,
            name: plugin.name,
            category: plugin.category,
            wave: plugin.wave,
            extensions: plugin.extensions,
            file_names: plugin.file_names,
            tools: plugin.tools.iter().map(tool_info).collect(),
        })
        .collect())
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct PluginStatus {
    id: &'static str,
    tools: Vec<ToolStatus>,
    needs: Vec<NeedStatus>,
}

fn find(id: &str) -> AppResult<&'static Plugin> {
    catalog::plugin(id).ok_or_else(|| AppError::msg(format!("There is no plugin called {id}.")))
}

fn find_tool(plugin: &'static Plugin, id: &str) -> AppResult<&'static Tool> {
    plugin
        .tool(id)
        .ok_or_else(|| AppError::msg(format!("{} has no tool called {id}.", plugin.name)))
}

async fn plugin_status(locator: &Locator, plugin: &'static Plugin) -> PluginStatus {
    let mut tools = Vec::new();
    for tool in plugin.tools {
        tools.push(probe::tool_status(locator, plugin, tool).await);
    }
    let needs: HashSet<Needs> = plugin.tools.iter().filter_map(|tool| tool.needs).collect();
    let mut needs: Vec<Needs> = needs.into_iter().collect();
    needs.sort_by_key(|needs| format!("{needs:?}"));
    let mut statuses = Vec::new();
    for needs in needs {
        statuses.push(probe::need_status(locator, needs).await);
    }
    PluginStatus {
        id: plugin.id,
        tools,
        needs: statuses,
    }
}

#[tauri::command]
pub async fn plugins_status(app: AppHandle, ids: Vec<String>) -> AppResult<Vec<PluginStatus>> {
    let plugins: Vec<&'static Plugin> = ids
        .iter()
        .filter_map(|id| catalog::plugin(id))
        .filter(|plugin| !plugin.is_planned())
        .collect();
    let dir = plugins_dir(&app)?;
    let mut probes = tokio::task::JoinSet::new();
    for (index, plugin) in plugins.into_iter().enumerate() {
        let dir = dir.clone();
        probes.spawn(async move {
            let locator = blocking(move || Ok(Locator::new(dir))).await;
            match locator {
                Ok(locator) => Some((index, plugin_status(&locator, plugin).await)),
                Err(_) => None,
            }
        });
    }
    let mut statuses: Vec<(usize, PluginStatus)> =
        probes.join_all().await.into_iter().flatten().collect();
    statuses.sort_by_key(|(index, _)| *index);
    Ok(statuses.into_iter().map(|(_, status)| status).collect())
}

#[derive(Clone, Copy, PartialEq, Debug)]
enum Busy {
    Downloading,
    Removing,
}

#[derive(Default)]
pub struct Plugins {
    busy: Mutex<HashMap<(String, String), Busy>>,
}

struct Claim<'a> {
    plugins: &'a Plugins,
    keys: Vec<(String, String)>,
}

impl Drop for Claim<'_> {
    fn drop(&mut self) {
        if let Ok(mut busy) = self.plugins.busy.lock() {
            for key in &self.keys {
                busy.remove(key);
            }
        }
    }
}

impl Plugins {
    fn claim(&self, plugin: &Plugin, tools: &[&Tool], work: Busy) -> AppResult<Claim<'_>> {
        let mut busy = self
            .busy
            .lock()
            .map_err(|_| AppError::msg("The plugin list is unavailable. Restart Mood Code."))?;
        let keys: Vec<(String, String)> = tools
            .iter()
            .map(|tool| (plugin.id.to_owned(), tool.id.to_owned()))
            .collect();
        for (key, tool) in keys.iter().zip(tools) {
            if let Some(current) = busy.get(key) {
                return Err(AppError::msg(match current {
                    Busy::Downloading => {
                        format!("{} is downloading. Try again when it finishes.", tool.name)
                    }
                    Busy::Removing => format!("{} is being removed.", tool.name),
                }));
            }
        }
        for key in &keys {
            busy.insert(key.clone(), work);
        }
        Ok(Claim {
            plugins: self,
            keys,
        })
    }
}

pub(crate) async fn install_tool(
    dir: &Path,
    plugin: &'static Plugin,
    tool: &'static Tool,
    on_progress: impl FnMut(DownloadProgress),
) -> AppResult<()> {
    let root = dir.join(plugin.id);
    match &tool.install {
        Install::Download(download) => {
            let release = download.release().ok_or_else(|| {
                AppError::msg(format!("{} has no build for this computer.", tool.name))
            })?;
            download::install(&root, release, on_progress).await?;
        }
        Install::Npm { lock, .. } => {
            let lock = npm::lock(lock).ok_or_else(|| {
                AppError::msg(format!("The pinned {} package list is missing.", tool.name))
            })?;
            npm::install(&root.join(tool.id), lock, tool.name, on_progress).await?;
        }
        _ => {
            return Err(AppError::msg(format!(
                "{} is not downloaded by Mood Code.",
                tool.name
            )));
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn plugin_tool_install(
    app: AppHandle,
    plugins: State<'_, Plugins>,
    plugin: String,
    tool: String,
    on_progress: Channel<DownloadProgress>,
) -> AppResult<ToolStatus> {
    let plugin = find(&plugin)?;
    let tool = find_tool(plugin, &tool)?;
    let dir = plugins_dir(&app)?;
    let _claim = plugins.claim(plugin, &[tool], Busy::Downloading)?;
    install_tool(&dir, plugin, tool, |progress| {
        let _ = on_progress.send(progress);
    })
    .await?;
    let locator = blocking(move || Ok(Locator::new(dir))).await?;
    Ok(probe::tool_status(&locator, plugin, tool).await)
}

async fn remove_tools(
    dir: &Path,
    plugin: &'static Plugin,
    tools: &[&'static Tool],
) -> AppResult<()> {
    let locator = Locator {
        plugins: dir.to_path_buf(),
        dirs: Vec::new(),
        use_xcrun: false,
    };
    for tool in tools {
        if let Some(path) = locator.tool_dir(plugin, tool) {
            download::remove_dir(&path).await?;
        }
    }
    let root = dir.join(plugin.id);
    if std::fs::read_dir(&root).is_ok_and(|mut entries| entries.next().is_none()) {
        let _ = tokio::fs::remove_dir(&root).await;
    }
    Ok(())
}

#[tauri::command]
pub async fn plugin_tool_remove(
    app: AppHandle,
    plugins: State<'_, Plugins>,
    plugin: String,
    tool: String,
) -> AppResult<ToolStatus> {
    let plugin = find(&plugin)?;
    let tool = find_tool(plugin, &tool)?;
    let dir = plugins_dir(&app)?;
    let _claim = plugins.claim(plugin, &[tool], Busy::Removing)?;
    remove_tools(&dir, plugin, &[tool]).await?;
    let locator = blocking(move || Ok(Locator::new(dir))).await?;
    Ok(probe::tool_status(&locator, plugin, tool).await)
}

#[tauri::command]
pub async fn plugin_remove(
    app: AppHandle,
    plugins: State<'_, Plugins>,
    plugin: String,
) -> AppResult<()> {
    let plugin = find(&plugin)?;
    let tools: Vec<&'static Tool> = plugin.tools.iter().collect();
    let dir = plugins_dir(&app)?;
    let _claim = plugins.claim(plugin, &tools, Busy::Removing)?;
    remove_tools(&dir, plugin, &tools).await
}

#[tauri::command]
pub async fn plugins_adopt(app: AppHandle) -> AppResult<Vec<migrate::Adopted>> {
    let data = store::data_dir(&app)?;
    blocking(move || migrate::adopt(&data)).await
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LanguageCount {
    plugin: &'static str,
    files: usize,
}

fn sorted_counts(counts: HashMap<&'static str, usize>) -> Vec<LanguageCount> {
    let mut counts: Vec<LanguageCount> = counts
        .into_iter()
        .map(|(plugin, files)| LanguageCount { plugin, files })
        .collect();
    counts.sort_by(|a, b| b.files.cmp(&a.files).then(a.plugin.cmp(b.plugin)));
    counts
}

fn count_languages(roots: &[PathBuf]) -> Vec<LanguageCount> {
    let mut counts: HashMap<&'static str, usize> = HashMap::new();
    for root in roots {
        let walker = ignore::WalkBuilder::new(root)
            .hidden(true)
            .max_depth(Some(12))
            .build();
        for entry in walker
            .filter_map(Result::ok)
            .filter(|entry| entry.file_type().is_some_and(|kind| kind.is_file()))
            .take(MAX_SCANNED_FILES)
        {
            let name = entry.file_name().to_string_lossy();
            if let Some(plugin) = catalog::for_file(&name) {
                *counts.entry(plugin.id).or_default() += 1;
            }
        }
    }
    sorted_counts(counts)
}

#[tauri::command]
pub async fn plugins_languages(roots: Vec<String>) -> AppResult<Vec<LanguageCount>> {
    blocking(move || {
        let roots: Vec<PathBuf> = roots.into_iter().map(PathBuf::from).collect();
        Ok(count_languages(&roots))
    })
    .await
}

#[tauri::command]
pub async fn icon_theme_load(
    app: AppHandle,
    theme: String,
    scheme: String,
) -> AppResult<icons::IconTheme> {
    let plugin = find(&theme)?;
    if plugin.category != Category::IconTheme {
        return Err(AppError::msg(format!(
            "{} is not an icon theme.",
            plugin.name
        )));
    }
    let tool = find_tool(plugin, "icons")?;
    let dir = plugins_dir(&app)?;
    let locator = Locator {
        plugins: dir,
        dirs: Vec::new(),
        use_xcrun: false,
    };
    let Install::Download(download) = &tool.install else {
        return Err(AppError::msg(format!("{} is not installed.", plugin.name)));
    };
    let release = download
        .release()
        .ok_or_else(|| AppError::msg(format!("{} is not installed.", plugin.name)))?;
    let (path, ..) = locator
        .managed(plugin, tool)
        .ok_or_else(|| AppError::msg(format!("{} is not installed.", plugin.name)))?;
    let root = path
        .ancestors()
        .nth(Path::new(release.binary).components().count())
        .map(Path::to_path_buf)
        .ok_or_else(|| AppError::msg(format!("{} is not installed.", plugin.name)))?;
    app.asset_protocol_scope()
        .allow_directory(&root, true)
        .map_err(|error| AppError::msg(format!("Could not show {}: {error}", plugin.name)))?;
    if plugin.id == "seti" {
        let mapping = release.binary;
        return blocking(move || icons::load_seti(&root, mapping, &scheme)).await;
    }
    let file = icons::theme_file(plugin.id, release.binary, &scheme);
    blocking(move || icons::load(&root, &file, &scheme)).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn project_files_are_counted_per_language_plugin() {
        let temp = tempfile::tempdir().unwrap();
        for file in ["a.go", "b.go", "c.py", "notes.txt", "web/x.tsx"] {
            let path = temp.path().join(file);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, "").unwrap();
        }
        let counts = count_languages(&[temp.path().to_path_buf()]);
        assert_eq!(
            counts,
            vec![
                LanguageCount {
                    plugin: "go",
                    files: 2
                },
                LanguageCount {
                    plugin: "python",
                    files: 1
                },
                LanguageCount {
                    plugin: "typescript",
                    files: 1
                },
            ]
        );
    }

    #[test]
    fn a_download_and_a_removal_of_one_tool_exclude_each_other() {
        let plugins = Plugins::default();
        let shell = catalog::plugin("shell").unwrap();
        let shfmt = shell.tool("shfmt").unwrap();
        let shellcheck = shell.tool("shellcheck").unwrap();
        let download = plugins.claim(shell, &[shfmt], Busy::Downloading).unwrap();
        assert!(plugins.claim(shell, &[shfmt], Busy::Removing).is_err());
        let all: Vec<&Tool> = shell.tools.iter().collect();
        assert!(plugins.claim(shell, &all, Busy::Removing).is_err());
        let other = plugins
            .claim(shell, &[shellcheck], Busy::Downloading)
            .unwrap();
        drop(download);
        drop(other);
        assert!(plugins.claim(shell, &all, Busy::Removing).is_ok());
    }

    #[tokio::test]
    async fn removing_a_plugin_deletes_only_mood_codes_copies() {
        let temp = tempfile::tempdir().unwrap();
        let dir = temp.path().join("plugins");
        let go = catalog::plugin("go").unwrap();
        let lint = dir.join("go/golangci-lint/2.16.0/golangci-lint");
        std::fs::create_dir_all(lint.parent().unwrap()).unwrap();
        std::fs::write(&lint, "").unwrap();
        std::fs::create_dir_all(dir.join("python/ruff/0.17.6")).unwrap();
        let tools: Vec<&'static Tool> = go.tools.iter().collect();
        remove_tools(&dir, go, &tools).await.unwrap();
        assert!(!dir.join("go").exists());
        assert!(dir.join("python/ruff/0.17.6").exists());
    }

    #[test]
    fn the_catalog_lists_toolchain_commands_and_sizes() {
        let rust = catalog::plugin("rust").unwrap();
        let info: Vec<ToolInfo> = rust.tools.iter().map(tool_info).collect();
        assert_eq!(info[0].commands, ["rustup component add rustfmt"]);
        assert_eq!(info[0].uninstall, Some("rustup component remove rustfmt"));
        let released = matches!(&rust.tools[1].install, Install::Download(download) if download.release().is_some());
        assert_eq!(info[1].size.is_some_and(|size| size > 10_000_000), released);
        assert!(matches!(info[1].kind, Kind::Download));
    }
}

#[cfg(test)]
mod network_tests {
    use super::*;

    // Downloads real files; run with `cargo test -- --ignored plugins::network_tests`.
    #[tokio::test]
    #[ignore = "downloads from GitHub, PyPI and npm"]
    async fn pinned_downloads_install_and_run() {
        let temp = tempfile::tempdir().unwrap();
        let dir = temp.path().join("plugins");
        for (plugin, tool, args) in [
            ("shell", "shellcheck", &["--version"][..]),
            ("cpp", "clangd", &["--version"][..]),
            ("shell", "bash-language-server", &[][..]),
        ] {
            let plugin = catalog::plugin(plugin).unwrap();
            let tool = plugin.tool(tool).unwrap();
            install_tool(&dir, plugin, tool, |_| {}).await.unwrap();
            let locator = Locator {
                plugins: dir.clone(),
                dirs: Vec::new(),
                use_xcrun: false,
            };
            let Some((path, _, false)) = locator.managed(plugin, tool) else {
                panic!("{} is not installed", tool.id);
            };
            if !args.is_empty() {
                assert!(probe::run_probe(&path, args).await.is_some(), "{}", tool.id);
            }
        }
        let seti = catalog::plugin("seti").unwrap();
        install_tool(&dir, seti, seti.tool("icons").unwrap(), |_| {})
            .await
            .unwrap();
        let root = dir.join("seti/icons/1.11.0");
        let theme =
            icons::load_seti(&root, "styles/components/icons/mapping.less", "dark").unwrap();
        assert!(theme.file_extensions.len() > 200);
        assert!(theme.file_extensions.contains_key("go"));
        assert!(theme.file_names.contains_key("dockerfile"));
        assert!(theme.icons.values().all(|path| Path::new(path).is_file()));
        let node_modules = dir.join("shell/bash-language-server/5.8.1/node_modules");
        assert!(
            node_modules
                .join("vscode-languageserver/package.json")
                .is_file()
        );
    }
}
