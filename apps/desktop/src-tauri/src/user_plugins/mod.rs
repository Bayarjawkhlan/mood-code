mod host;
mod library;
mod loading;
pub mod lockdown;
mod manifest;
mod paths;
pub mod run;
mod scaffold;
mod serve;
mod source;
mod storage;
pub mod text;

use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;

use notify::Watcher;
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::sync::mpsc::{UnboundedReceiver, UnboundedSender, unbounded_channel};
use tokio::sync::oneshot;

use crate::app::store;
use crate::appearance::themes::theme_files;
use crate::bots::{FoundPackage, package};
use crate::error::{AppError, AppResult, blocking};
use crate::plugins::icons::{self, IconTheme};

#[cfg(all(test, unix))]
pub use library::tests as testing;
pub use library::{Library, Plugin};
pub use paths::{is_git_name, is_secret_name};
pub use serve::{SCHEME, handle};

const CHANGED: &str = "user-plugins-changed";
const QUIET: Duration = Duration::from_millis(300);

#[derive(Default)]
struct Watched {
    folders: Vec<(String, PathBuf)>,
    _watcher: Option<notify::RecommendedWatcher>,
}

#[derive(Default)]
pub struct UserPlugins {
    library: OnceLock<Arc<Library>>,
    edits: OnceLock<UnboundedSender<String>>,
    watched: Mutex<Watched>,
    pub lockdown: lockdown::Lockdown,
    limits: host::Limits,
    // Adding, updating and removing move whole folders, so they take turns.
    turn: tokio::sync::Mutex<()>,
    downloads: Downloads,
}

#[derive(Default)]
struct Downloads(Mutex<HashMap<String, oneshot::Sender<()>>>);

impl Downloads {
    async fn run<T>(
        &self,
        request: String,
        work: impl Future<Output = AppResult<T>>,
    ) -> AppResult<T> {
        let (sender, cancelled) = oneshot::channel();
        if let Ok(mut running) = self.0.lock() {
            running.insert(request.clone(), sender);
        }
        // Dropping the work kills its git and deletes what it fetched so far.
        let result = tokio::select! {
            result = work => result,
            Ok(()) = cancelled => Err(AppError::msg("The download was cancelled.")),
        };
        if let Ok(mut running) = self.0.lock() {
            running.remove(&request);
        }
        result
    }

    fn cancel(&self, request: &str) {
        let sender = self
            .0
            .lock()
            .ok()
            .and_then(|mut running| running.remove(request));
        if let Some(sender) = sender {
            let _ = sender.send(());
        }
    }
}

impl UserPlugins {
    pub fn library(&self) -> AppResult<Arc<Library>> {
        self.library
            .get()
            .cloned()
            .ok_or_else(|| AppError::msg("Your plugins are not loaded yet."))
    }

    fn rewatch(&self) {
        let (Some(library), Some(edits), Ok(mut watched)) =
            (self.library.get(), self.edits.get(), self.watched.lock())
        else {
            return;
        };
        let folders = library.folders();
        if watched.folders == folders {
            return;
        }
        let (known, sender) = (folders.clone(), edits.clone());
        let handler = move |event: notify::Result<notify::Event>| {
            let Ok(event) = event else {
                return;
            };
            if event.kind.is_access() {
                return;
            }
            for (id, folder) in &known {
                if event.paths.iter().any(|path| is_edit(folder, path)) {
                    let _ = sender.send(id.clone());
                }
            }
        };
        let mut watcher = notify::recommended_watcher(handler).ok();
        if let Some(watcher) = &mut watcher {
            for (_, folder) in &folders {
                if let Err(error) = watcher.watch(folder, notify::RecursiveMode::Recursive) {
                    eprintln!("Could not watch the plugin folder: {error}");
                }
            }
        }
        *watched = Watched {
            folders,
            _watcher: watcher,
        };
    }

    fn changed(&self, app: &AppHandle) {
        self.rewatch();
        if let Err(error) = app.emit(CHANGED, ()) {
            eprintln!("Could not report a plugin change: {error}");
        }
    }
}

fn is_edit(folder: &Path, path: &Path) -> bool {
    path.strip_prefix(folder).is_ok_and(|inside| {
        !paths::is_in_git(inside)
            && !inside.components().any(|part| {
                matches!(
                    part.as_os_str().to_str(),
                    Some("node_modules" | ".DS_Store")
                )
            })
    })
}

async fn follow_edits(app: AppHandle, mut edits: UnboundedReceiver<String>) {
    while let Some(first) = edits.recv().await {
        let mut ids = BTreeSet::from([first]);
        while let Ok(Some(next)) = tokio::time::timeout(QUIET, edits.recv()).await {
            ids.insert(next);
        }
        let plugins = app.state::<UserPlugins>();
        if let Ok(library) = plugins.library() {
            for id in &ids {
                library.touch(id);
            }
            plugins.changed(&app);
        }
    }
}

pub fn init(app: &AppHandle) {
    let plugins = app.state::<UserPlugins>();
    let data = match store::data_dir(app) {
        Ok(data) => data,
        Err(error) => {
            eprintln!("Your plugins are unavailable: {error}");
            return;
        }
    };
    let library = Library::open(data, env!("CARGO_PKG_VERSION"));
    let library = match store::user_dir(app) {
        Ok(home) => library.with_home(&home),
        Err(error) => {
            eprintln!("Your plugins are unavailable: {error}");
            return;
        }
    };
    let _ = plugins.library.set(Arc::new(library));
    let (sender, receiver) = unbounded_channel();
    let _ = plugins.edits.set(sender);
    plugins.rewatch();
    tauri::async_runtime::spawn(follow_edits(app.clone(), receiver));
}

async fn on_library<T: Send + 'static>(
    plugins: &UserPlugins,
    work: impl FnOnce(&Library) -> AppResult<T> + Send + 'static,
) -> AppResult<T> {
    let library = plugins.library()?;
    blocking(move || work(&library)).await
}

#[tauri::command]
pub async fn user_plugins_list(
    plugins: State<'_, UserPlugins>,
) -> AppResult<Vec<library::PluginInfo>> {
    on_library(&plugins, Library::list).await
}

#[tauri::command]
pub async fn user_plugin_inspect_folder(
    plugins: State<'_, UserPlugins>,
    path: PathBuf,
) -> AppResult<library::Review> {
    on_library(&plugins, move |library| library.inspect_folder(&path)).await
}

async fn unpack(
    library: Arc<Library>,
    files: source::Files,
    link: source::Link,
    resolved: source::Resolved,
    known: Option<String>,
) -> AppResult<library::Review> {
    blocking(move || {
        let copy = library.staging()?;
        files.write(copy.path())?;
        library.inspect_copy(copy, &link, &resolved, known.as_deref())
    })
    .await
}

async fn download(
    library: Arc<Library>,
    link: source::Link,
    resolved: source::Resolved,
    known: Option<String>,
) -> AppResult<library::Review> {
    let files = source::fetch(&link, &resolved).await?;
    unpack(library, files, link, resolved, known).await
}

#[tauri::command]
pub async fn user_plugin_inspect_git(
    plugins: State<'_, UserPlugins>,
    link: String,
    request: String,
) -> AppResult<library::Review> {
    let link = source::parse_link(&link)?;
    let git = async {
        let resolved = source::resolve(&link).await?;
        let files = source::fetch(&link, &resolved).await?;
        Ok((resolved, files))
    };
    let (resolved, files) = plugins.downloads.run(request, git).await?;
    unpack(plugins.library()?, files, link, resolved, None).await
}

#[tauri::command]
pub async fn user_plugin_inspect_cancel(
    plugins: State<'_, UserPlugins>,
    request: String,
) -> AppResult<()> {
    plugins.downloads.cancel(&request);
    Ok(())
}

#[tauri::command]
pub async fn user_plugin_review(
    plugins: State<'_, UserPlugins>,
    id: String,
) -> AppResult<library::Review> {
    on_library(&plugins, move |library| library.review(&id)).await
}

#[tauri::command]
pub async fn user_plugin_approve(
    app: AppHandle,
    plugins: State<'_, UserPlugins>,
    token: String,
) -> AppResult<String> {
    let _turn = plugins.turn.lock().await;
    let id = on_library(&plugins, move |library| library.approve(&token)).await?;
    plugins.changed(&app);
    Ok(id)
}

#[tauri::command]
pub async fn user_plugin_discard(plugins: State<'_, UserPlugins>, token: String) -> AppResult<()> {
    on_library(&plugins, move |library| library.discard(&token)).await
}

#[tauri::command]
pub async fn user_plugin_set_enabled(
    app: AppHandle,
    plugins: State<'_, UserPlugins>,
    id: String,
    enabled: bool,
) -> AppResult<()> {
    let _turn = plugins.turn.lock().await;
    on_library(&plugins, move |library| library.set_enabled(&id, enabled)).await?;
    plugins.changed(&app);
    Ok(())
}

#[derive(Serialize)]
pub struct Available {
    label: String,
    commit: String,
}

#[tauri::command]
pub async fn user_plugin_check_update(
    plugins: State<'_, UserPlugins>,
    id: String,
) -> AppResult<Option<Available>> {
    let (link, commit) = plugins.library()?.git_link(&id)?;
    let resolved = source::resolve(&link).await?;
    Ok((resolved.commit != commit).then_some(Available {
        label: resolved.label,
        commit: resolved.commit,
    }))
}

// Installs a version that has no access at all; anything else comes back as a review, and the old one keeps running.
#[tauri::command]
pub async fn user_plugin_update(
    app: AppHandle,
    plugins: State<'_, UserPlugins>,
    id: String,
) -> AppResult<Option<library::Review>> {
    let _turn = plugins.turn.lock().await;
    let library = plugins.library()?;
    let (link, _) = library.git_link(&id)?;
    let resolved = source::resolve(&link).await?;
    let review = download(library, link, resolved, Some(id)).await?;
    let review = on_library(&plugins, move |library| {
        if Library::needs_review(&review) {
            return Ok(Some(review));
        }
        library.approve(&review.token).map(|_| None)
    })
    .await?;
    if review.is_none() {
        plugins.changed(&app);
    }
    Ok(review)
}

#[tauri::command]
pub async fn user_plugin_reload(
    app: AppHandle,
    plugins: State<'_, UserPlugins>,
    id: String,
) -> AppResult<()> {
    plugins.library()?.touch(&id);
    plugins.changed(&app);
    Ok(())
}

#[tauri::command]
pub async fn user_plugin_remove(
    app: AppHandle,
    plugins: State<'_, UserPlugins>,
    id: String,
) -> AppResult<()> {
    let _turn = plugins.turn.lock().await;
    let removed = on_library(&plugins, move |library| library.remove(&id)).await;
    plugins.changed(&app);
    removed
}

#[tauri::command]
pub async fn user_plugin_check(
    plugins: State<'_, UserPlugins>,
    id: String,
) -> AppResult<Vec<manifest::Problem>> {
    on_library(&plugins, move |library| library.check(&id)).await
}

#[tauri::command]
pub async fn user_plugin_tool_loading(
    app: AppHandle,
    plugins: State<'_, UserPlugins>,
    id: String,
    tool: String,
    is_loading: bool,
) -> AppResult<()> {
    let was_stuck = on_library(&plugins, move |library| {
        if !is_loading {
            return library.loading.end(&id, &tool).map(|()| false);
        }
        library.active(&id)?;
        library.loading.start(&id, &tool)
    })
    .await?;
    if was_stuck {
        plugins.changed(&app);
    }
    Ok(())
}

fn read_text(plugin: &Plugin, path: &str, limit: u64) -> AppResult<String> {
    String::from_utf8(plugin.read_file(path, limit)?)
        .map(|text| text.trim_start_matches('\u{feff}').to_owned())
        .map_err(|_| AppError::msg(format!("{path} is not a text file.")))
}

fn missing(kind: &str) -> AppError {
    AppError::msg(format!("The plugin no longer has this {kind}."))
}

fn load_theme(library: &Library, id: &str, theme: &str) -> AppResult<BTreeMap<String, String>> {
    let plugin = library.active(id)?;
    let found = plugin
        .manifest
        .contributes
        .themes
        .iter()
        .find(|item| item.id == theme)
        .ok_or_else(|| missing("theme"))?;
    read_text(&plugin, &found.path, manifest::MAX_THEME_BYTES)?;
    Ok(theme_files(&found.path, |path| {
        read_text(&plugin, path, manifest::MAX_THEME_BYTES).ok()
    }))
}

fn load_icon_theme(library: &Library, id: &str, theme: &str, scheme: &str) -> AppResult<IconTheme> {
    let plugin = library.active(id)?;
    let found = plugin
        .manifest
        .contributes
        .icon_themes
        .iter()
        .find(|item| item.id == theme)
        .ok_or_else(|| missing("icon theme"))?;
    let text = read_text(&plugin, &found.path, manifest::MAX_THEME_BYTES)?;
    let mut loaded = icons::parse(&plugin.root, &found.path, &text, scheme)?;
    // The web view gets paths in the plugin and asks for them through the plugin's own address.
    loaded.icons = loaded
        .icons
        .into_iter()
        .filter_map(|(icon, path)| {
            let inside = Path::new(&path).strip_prefix(&plugin.root).ok()?;
            Some((icon, inside.to_str()?.replace('\\', "/")))
        })
        .collect::<HashMap<_, _>>();
    Ok(loaded)
}

fn load_prompt(library: &Library, id: &str, prompt: &str) -> AppResult<String> {
    let plugin = library.active(id)?;
    let found = plugin
        .manifest
        .contributes
        .prompts
        .iter()
        .find(|item| item.id == prompt)
        .ok_or_else(|| missing("prompt"))?;
    read_text(&plugin, &found.path, manifest::MAX_PROMPT_BYTES).map(|text| text::block(&text))
}

// The file is checked again: a folder plugin's files can change between two reads.
fn load_bot(library: &Library, id: &str, bot: &str) -> AppResult<FoundPackage> {
    let plugin = library.active(id)?;
    let found = plugin
        .manifest
        .contributes
        .bot_templates
        .iter()
        .find(|item| item.id == bot)
        .ok_or_else(|| missing("bot template"))?;
    let bytes = plugin.read_file(&found.path, package::MAX_BYTES as u64)?;
    FoundPackage::parse(&bytes, plugin.manifest.name.clone())
}

fn load_automation(library: &Library, id: &str, template: &str) -> AppResult<String> {
    let plugin = library.active(id)?;
    let found = plugin
        .manifest
        .contributes
        .automation_templates
        .iter()
        .find(|item| item.id == template)
        .ok_or_else(|| missing("automation template"))?;
    let bytes = plugin.read_file(&found.path, manifest::MAX_PROMPT_BYTES)?;
    manifest::instructions(bytes).map_err(|error| AppError::msg(format!("{} {error}", found.path)))
}

#[tauri::command]
pub async fn user_plugin_theme(
    plugins: State<'_, UserPlugins>,
    id: String,
    theme: String,
) -> AppResult<BTreeMap<String, String>> {
    on_library(&plugins, move |library| load_theme(library, &id, &theme)).await
}

#[tauri::command]
pub async fn user_plugin_icon_theme(
    plugins: State<'_, UserPlugins>,
    id: String,
    theme: String,
    scheme: String,
) -> AppResult<IconTheme> {
    on_library(&plugins, move |library| {
        load_icon_theme(library, &id, &theme, &scheme)
    })
    .await
}

#[tauri::command]
pub async fn user_plugin_prompt(
    plugins: State<'_, UserPlugins>,
    id: String,
    prompt: String,
) -> AppResult<String> {
    on_library(&plugins, move |library| load_prompt(library, &id, &prompt)).await
}

#[tauri::command]
pub async fn user_plugin_bot(
    plugins: State<'_, UserPlugins>,
    id: String,
    bot: String,
) -> AppResult<FoundPackage> {
    on_library(&plugins, move |library| load_bot(library, &id, &bot)).await
}

#[tauri::command]
pub async fn user_plugin_automation(
    plugins: State<'_, UserPlugins>,
    id: String,
    template: String,
) -> AppResult<String> {
    on_library(&plugins, move |library| {
        load_automation(library, &id, &template)
    })
    .await
}

fn project_folder(root: Option<PathBuf>) -> Option<PathBuf> {
    root.filter(|root| root.is_absolute() && root.is_dir())
}

#[tauri::command]
pub async fn user_plugin_run(
    plugins: State<'_, UserPlugins>,
    id: String,
    command: String,
    root: Option<PathBuf>,
) -> AppResult<host::RunReply> {
    let plugin = {
        let id = id.clone();
        on_library(&plugins, move |library| library.active(&id)).await?
    };
    let program = plugin
        .manifest
        .contributes
        .commands
        .iter()
        .find(|item| item.id == command)
        .and_then(|item| match &item.action {
            manifest::Action::RunProgram { program } => Some(program.clone()),
            _ => None,
        })
        .ok_or_else(|| missing("command"))?;
    let root = project_folder(root)
        .ok_or_else(|| AppError::msg("Open a project on this computer first."))?;
    let project = on_library(&plugins, move |library| {
        host::Project::open(&root, library.private())
    })
    .await?;
    host::run_program(
        &plugins.limits,
        plugin,
        project,
        &program,
        Vec::new(),
        String::new(),
    )
    .await
}

#[derive(Serialize)]
pub struct Created {
    id: String,
    path: PathBuf,
}

#[tauri::command]
pub async fn user_plugin_create(
    app: AppHandle,
    plugins: State<'_, UserPlugins>,
    kind: scaffold::Kind,
    name: String,
    parent: PathBuf,
) -> AppResult<Created> {
    let _turn = plugins.turn.lock().await;
    let created = on_library(&plugins, move |library| {
        let path = scaffold::create(library, kind, &name, &parent, env!("CARGO_PKG_VERSION"))?;
        let id = library.adopt(&path)?;
        Ok(Created { id, path })
    })
    .await?;
    plugins.changed(&app);
    Ok(created)
}

#[tauri::command]
pub async fn plugin_host_call(
    plugins: State<'_, UserPlugins>,
    plugin: String,
    call: String,
    args: String,
    root: Option<PathBuf>,
) -> AppResult<host::Reply> {
    let library = plugins.library()?;
    host::handle(
        &library,
        &plugins.limits,
        &plugin,
        &call,
        &args,
        project_folder(root),
    )
    .await
}

#[cfg(test)]
mod tests {
    use super::library::tests::{Fixture, manifest};
    use super::*;
    use serde_json::json;

    #[tokio::test]
    async fn only_the_cancelled_download_ends() {
        let downloads = Downloads::default();
        let endless = downloads.run("a".into(), std::future::pending::<AppResult<()>>());
        let (ended, ()) = tokio::join!(endless, async {
            downloads.cancel("b");
            downloads.cancel("a");
        });
        assert!(ended.unwrap_err().to_string().contains("cancelled"));
        let done = downloads.run("a".into(), async { Ok(1) }).await;
        assert_eq!(done.unwrap(), 1);
        assert!(downloads.0.lock().unwrap().is_empty());
    }

    #[test]
    fn edits_reload_a_plugin_but_git_and_dependencies_do_not() {
        let root = Path::new("/p/one");
        for path in ["/p/one/a.html", "/p/one", "/p/one/themes/x.json"] {
            assert!(is_edit(root, Path::new(path)), "{path}");
        }
        for path in [
            "/p/two/a.html",
            "/p/one/.git/index",
            "/p/one/node_modules/x/y.js",
            "/p/one/.DS_Store",
        ] {
            assert!(!is_edit(root, Path::new(path)), "{path}");
        }
    }

    #[test]
    fn templates_come_from_an_active_plugin_and_are_checked_again() {
        let fixture = Fixture::new();
        let mut value = manifest("one");
        value["contributes"] = json!({
            "botTemplates": [{ "id": "moss", "title": "Moss", "description": "Reviews.", "path": "moss.json" }],
            "automationTemplates": [{
                "id": "audit", "title": "Audit", "description": "Looks.", "workspace": "none", "path": "audit.md",
                "when": { "type": "github", "event": "ciFailed" }
            }]
        });
        let root = fixture.temp.path().join("one");
        std::fs::create_dir_all(&root).unwrap();
        let bot = json!({ "format": "mood-bot", "version": 1, "name": "Moss", "face": null, "soul": "# Moss" });
        std::fs::write(root.join("moss.json"), bot.to_string()).unwrap();
        std::fs::write(root.join("audit.md"), "Audit\u{200b} it.\n").unwrap();
        fixture.add_folder("one", &value);
        let library = &fixture.library;
        let found = serde_json::to_value(load_bot(library, "one", "moss").unwrap()).unwrap();
        assert_eq!(found["package"]["soul"], "# Moss");
        assert_eq!(
            found["source"],
            library.active("one").unwrap().manifest.name
        );
        assert_eq!(
            load_automation(library, "one", "audit").unwrap(),
            "Audit it."
        );

        let mut full = bot.clone();
        full["accessOwner"] = json!("full");
        std::fs::write(root.join("moss.json"), full.to_string()).unwrap();
        assert!(load_bot(library, "one", "moss").is_err());

        std::fs::write(root.join("moss.json"), bot.to_string()).unwrap();
        library.set_enabled("one", false).unwrap();
        assert!(load_bot(library, "one", "moss").is_err());
        assert!(load_automation(library, "one", "audit").is_err());
    }

    #[test]
    fn themes_icons_and_prompts_come_from_an_active_plugin_only() {
        let fixture = Fixture::new();
        let mut value = manifest("one");
        value["contributes"] = json!({
            "themes": [{ "id": "dusk", "title": "Dusk", "kind": "dark", "path": "t/dusk.json" }],
            "iconThemes": [{ "id": "mono", "title": "Mono", "path": "i/theme.json" }],
            "prompts": [{ "id": "p", "title": "P", "path": "p.md" }]
        });
        let root = fixture.temp.path().join("one");
        for (path, text) in [
            (
                "t/dusk.json",
                r##"{ "include": "./base.json", "colors": { "editor.background": "#000000" } }"##,
            ),
            (
                "t/base.json",
                r#"{ "include": "../../outside.json", "tokenColors": [] }"#,
            ),
            ("../outside.json", "{}"),
            (
                "i/theme.json",
                r#"{ "file": "f", "iconDefinitions": {
                    "f": { "iconPath": "./f.svg" },
                    "up": { "iconPath": "../../x.svg" },
                    "js": { "iconPath": "./f.js" }
                } }"#,
            ),
            ("i/f.svg", "<svg/>"),
            ("p.md", "\u{feff}Do\u{e0041}\u{202e} it\n"),
        ] {
            let path = root.join(path);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, text).unwrap();
        }
        fixture.add_folder("one", &value);
        let library = &fixture.library;
        let files = load_theme(library, "one", "dusk").unwrap();
        let names: Vec<&str> = files.keys().map(String::as_str).collect();
        assert_eq!(names, ["extension/t/base.json", "extension/t/dusk.json"]);
        let icons = load_icon_theme(library, "one", "mono", "dark").unwrap();
        assert_eq!(icons.icons, HashMap::from([("f".into(), "i/f.svg".into())]));
        assert_eq!(load_prompt(library, "one", "p").unwrap(), "Do it\n");
        assert!(load_theme(library, "one", "other").is_err());

        library.set_enabled("one", false).unwrap();
        assert!(load_theme(library, "one", "dusk").is_err());
        assert!(load_icon_theme(library, "one", "mono", "dark").is_err());
        assert!(load_prompt(library, "one", "p").is_err());
    }
}
