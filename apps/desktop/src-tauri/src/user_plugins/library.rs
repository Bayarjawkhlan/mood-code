use std::collections::{BTreeMap, HashMap};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use super::loading::Loading;
use super::manifest::{self, Manifest, PLUGIN_PLACEHOLDER, Permission, Problem};
use super::run::{self, Launch};
use super::source::{self, FileHashes, Link, Resolved};
use super::text::skeleton;
use super::{paths, storage};
use crate::error::{AppError, AppResult};
use crate::plugins::catalog::CATALOG;
use crate::workspace::fs::write_atomic;

const RECORDS_FILE: &str = "user-plugins.json";
const COPIES_DIR: &str = "user-plugins";
const RECORDS_VERSION: u32 = 1;
const MAX_PENDING: usize = 8;
// The built-in icon theme, and the host Windows puts before the id in a plugin's address.
const RESERVED_IDS: [&str; 2] = ["material", "localhost"];

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Source {
    Folder {
        path: PathBuf,
    },
    Git {
        url: String,
        // What the user asked for; without one, updates follow the newest version.
        reference: Option<String>,
        label: String,
        commit: String,
        hash: String,
    },
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
pub struct Grants {
    digest: String,
    permissions: Vec<String>,
    network: Vec<String>,
    commands: Vec<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
struct Record {
    name: String,
    source: Source,
    enabled: bool,
    grants: Grants,
}

#[derive(Serialize, Deserialize, Default)]
struct RecordsFile {
    version: u32,
    plugins: BTreeMap<String, Record>,
}

#[derive(Debug)]
pub struct Plugin {
    pub id: String,
    pub root: PathBuf,
    pub manifest: Manifest,
    // The approved bytes of an installed copy; a folder plugin has none, its files are the user's to edit.
    files: Option<FileHashes>,
    hash: Option<String>,
}

impl Plugin {
    pub fn read_file(&self, relative: &str, limit: u64) -> AppResult<Vec<u8>> {
        let relative = paths::clean_relative(relative).map_err(AppError::msg)?;
        let (path, bytes) = paths::read_inside(&self.root, &relative, limit)?;
        let real = path
            .strip_prefix(&self.root)
            .map_err(|_| AppError::msg("The file is outside the plugin."))?;
        let name = real
            .file_name()
            .map(|name| name.to_string_lossy().into_owned())
            .unwrap_or_default();
        if paths::is_in_git(real) || paths::is_secret_name(&name) {
            return Err(AppError::msg(format!("{relative} is never served.")));
        }
        if let Some(files) = &self.files {
            let approved = files.get(&real.to_string_lossy().replace('\\', "/"));
            let hash: [u8; 32] = Sha256::digest(&bytes).into();
            if approved != Some(&hash) {
                return Err(changed_on_disk());
            }
        }
        Ok(bytes)
    }

    fn verify(&self) -> AppResult<()> {
        match &self.hash {
            Some(hash) if source::hash_folder(&self.root)?.0 != *hash => Err(changed_on_disk()),
            _ => Ok(()),
        }
    }

    pub fn allows(&self, permission: Permission) -> bool {
        self.manifest.permissions.contains(&permission)
    }

    // A command that names the plugin's own files runs only while those files are the approved ones.
    pub fn launch(&self, command: &[String], file: Option<&Path>) -> AppResult<Launch> {
        if command.iter().any(|arg| arg.contains(PLUGIN_PLACEHOLDER)) {
            self.verify()?;
        }
        run::launch(command, &self.root, file)
    }
}

fn changed_on_disk() -> AppError {
    AppError::msg("The plugin’s files changed after you approved them. Update it or add it again.")
}

struct Loaded {
    text: String,
    plugin: Arc<Plugin>,
}

struct Pending {
    id: String,
    name: String,
    is_known: bool,
    source: Source,
    grants: Grants,
    copy: Option<tempfile::TempDir>,
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CommandInfo {
    // programs, formatters or languageServers.
    kind: &'static str,
    id: String,
    title: Option<String>,
    line: String,
    allow_args: bool,
    allow_stdin: bool,
    runs_any_code: bool,
    is_new: bool,
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
struct UpdateInfo {
    label: String,
    changed_files: usize,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Review {
    pub token: String,
    is_known: bool,
    source: Source,
    manifest: Manifest,
    commands: Vec<CommandInfo>,
    new_permissions: Vec<String>,
    new_hosts: Vec<String>,
    // Set for a new version of an installed plugin, which keeps running until this review is approved.
    update: Option<UpdateInfo>,
}

#[derive(Serialize, Debug, PartialEq, Clone, Copy)]
#[serde(rename_all = "camelCase")]
pub enum Health {
    Ready,
    Review,
    Broken,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct PluginInfo {
    pub id: String,
    name: String,
    source: Source,
    enabled: bool,
    health: Health,
    problems: Vec<Problem>,
    manifest: Option<Manifest>,
    commands: Vec<CommandInfo>,
    dir: String,
    revision: String,
    // Tools that never answered before the app last ended.
    stuck_tools: Vec<String>,
}

// Programs that run whatever text they are given, on stdin or as an argument.
const INTERPRETERS: [&str; 34] = [
    "sh",
    "bash",
    "zsh",
    "fish",
    "dash",
    "ash",
    "ksh",
    "mksh",
    "csh",
    "tcsh",
    "nu",
    "xonsh",
    "elvish",
    "pwsh",
    "powershell",
    "cmd",
    "node",
    "nodejs",
    "deno",
    "bun",
    "python",
    "pythonw",
    "pypy",
    "ipython",
    "ruby",
    "irb",
    "perl",
    "php",
    "lua",
    "luajit",
    "tclsh",
    "osascript",
    "rscript",
    "swift",
];
// Programs that run others, or code of the arguments, when they get arguments.
const LAUNCHERS: [&str; 41] = [
    "env",
    "xargs",
    "find",
    "nohup",
    "nice",
    "time",
    "timeout",
    "sudo",
    "doas",
    "command",
    "exec",
    "open",
    "launchctl",
    "ssh",
    "script",
    "awk",
    "gawk",
    "mawk",
    "sed",
    "vim",
    "vi",
    "nvim",
    "emacs",
    "make",
    "gmake",
    "just",
    "git",
    "gh",
    "tar",
    "npm",
    "npx",
    "pnpm",
    "yarn",
    "bunx",
    "uv",
    "uvx",
    "pipx",
    "cargo",
    "go",
    "docker",
    "expect",
];

// `python3.12` and `Bash.exe` count as `python` and `bash`.
fn program_name(command: &[String]) -> String {
    let name = command.first().map_or("", String::as_str).to_lowercase();
    name.strip_suffix(".exe")
        .unwrap_or(&name)
        .trim_end_matches(|char: char| char.is_ascii_digit() || matches!(char, '.' | '-'))
        .to_owned()
}

fn runs_any_code(kind: &str, command: &[String], allow_args: bool, allow_stdin: bool) -> bool {
    let name = program_name(command);
    let is_interpreter = INTERPRETERS.contains(&name.as_str());
    // A formatter gets the file on stdin, and an interpreter without a script runs that.
    let is_fed = kind == "formatters" && command.iter().skip(1).all(|arg| arg.starts_with('-'));
    (is_interpreter && (allow_args || allow_stdin || is_fed || has_inline_code(command)))
        || (allow_args && LAUNCHERS.contains(&name.as_str()))
}

// Code on the command line is short enough to skim past, and a script such as `curl … | sh` can fetch the rest.
fn has_inline_code(command: &[String]) -> bool {
    command.iter().skip(1).any(|arg| {
        let is_short = arg.starts_with('-') && !arg.starts_with("--") && arg.is_ascii();
        matches!(arg.to_lowercase().as_str(), "eval" | "/c" | "/k")
            || ["--eval", "--print", "--command", "--execute"]
                .iter()
                .any(|flag| {
                    arg.strip_prefix(flag)
                        .is_some_and(|rest| rest.is_empty() || rest.starts_with('='))
                })
            || (is_short && arg[1..].contains(['c', 'e', 'r', 'p', 'E']))
    })
}

fn command_infos(manifest: &Manifest, approved: Option<&Grants>) -> Vec<CommandInfo> {
    let info = |kind, id: &str, title: Option<&str>, command: &[String], flags: (bool, bool)| {
        let line = manifest::command_line(command);
        let (allow_args, allow_stdin) = flags;
        CommandInfo {
            is_new: approved.is_some_and(|grants| {
                !grants
                    .commands
                    .contains(&grant_line(kind, id, &line, allow_args, allow_stdin))
            }),
            runs_any_code: runs_any_code(kind, command, allow_args, allow_stdin),
            kind,
            id: id.to_owned(),
            title: title.map(str::to_owned),
            line,
            allow_args,
            allow_stdin,
        }
    };
    let contributes = &manifest.contributes;
    let programs = manifest.programs.iter().map(|item| {
        let flags = (item.allow_args, item.allow_stdin);
        info("programs", &item.id, None, &item.command, flags)
    });
    let none = (false, false);
    let formatters = contributes.formatters.iter().map(|item| {
        info(
            "formatters",
            &item.id,
            Some(&item.title),
            &item.command,
            none,
        )
    });
    let servers = contributes.language_servers.iter().map(|item| {
        info(
            "languageServers",
            &item.id,
            Some(&item.title),
            &item.command,
            none,
        )
    });
    programs.chain(formatters).chain(servers).collect()
}

fn grant_line(kind: &str, id: &str, line: &str, allow_args: bool, allow_stdin: bool) -> String {
    format!("{kind} {id} {allow_args} {allow_stdin} {line}")
}

fn grants_of(manifest: &Manifest) -> Grants {
    Grants {
        digest: manifest.grants_digest(),
        permissions: manifest
            .permissions
            .iter()
            .map(|item| item.name().to_owned())
            .collect(),
        network: manifest.network.clone(),
        commands: command_infos(manifest, None)
            .iter()
            .map(|item| {
                grant_line(
                    item.kind,
                    &item.id,
                    &item.line,
                    item.allow_args,
                    item.allow_stdin,
                )
            })
            .collect(),
    }
}

// Names compare by how they look, so neither “Type Script” nor Cyrillic letters pass for a name of Mood Code.
fn reserved(manifest: &Manifest) -> Vec<Problem> {
    const OWN_NAME: &str = "Mood Code";
    let mut problems = Vec::new();
    let id = &manifest.id;
    if RESERVED_IDS.contains(&id.as_str()) || CATALOG.iter().any(|plugin| plugin.id == id) {
        problems.push(Problem::new(
            "id",
            format!("“{id}” belongs to a built-in plugin. Pick another id."),
        ));
    }
    let name = skeleton(&manifest.name);
    if name.contains(&skeleton(OWN_NAME)) {
        problems.push(Problem::new(
            "name",
            "This looks like Mood Code itself. Pick another name.",
        ));
    }
    if CATALOG.iter().any(|plugin| skeleton(plugin.name) == name) {
        problems.push(Problem::new(
            "name",
            "A built-in plugin has this name. Pick another one.",
        ));
    }
    problems
}

pub fn problems_error(problems: &[Problem]) -> AppError {
    let lines: Vec<String> = problems
        .iter()
        .map(|problem| match problem.path.as_str() {
            "" => problem.message.clone(),
            path => format!("{path}: {}", problem.message),
        })
        .collect();
    AppError::msg(lines.join("\n"))
}

pub struct Library {
    data: PathBuf,
    app_version: String,
    records: Mutex<BTreeMap<String, Record>>,
    loaded: Mutex<HashMap<String, Loaded>>,
    pending: Mutex<HashMap<String, Pending>>,
    revisions: Mutex<HashMap<String, u64>>,
    pub loading: Loading,
    private: paths::Private,
}

fn lock<T>(mutex: &Mutex<T>) -> AppResult<MutexGuard<'_, T>> {
    mutex
        .lock()
        .map_err(|_| AppError::msg("Your plugins are unavailable. Restart Mood Code."))
}

impl Library {
    pub fn open(data: PathBuf, app_version: &str) -> Self {
        let path = data.join(RECORDS_FILE);
        let records = match std::fs::read(&path) {
            Ok(bytes) => match serde_json::from_slice::<RecordsFile>(&bytes) {
                Ok(file) if file.version == RECORDS_VERSION => file.plugins,
                _ => {
                    // Kept aside: without readable approvals no plugin may load.
                    let _ = std::fs::rename(&path, path.with_extension("json.bak"));
                    BTreeMap::new()
                }
            },
            Err(_) => BTreeMap::new(),
        };
        Self {
            loading: Loading::open(&data),
            private: paths::Private::new(&data, None),
            data,
            app_version: app_version.to_owned(),
            records: Mutex::new(records),
            loaded: Mutex::default(),
            pending: Mutex::default(),
            revisions: Mutex::default(),
        }
    }

    // `home` holds the user's schedules and notes, which plugins stay out of as they stay out of the app's data.
    pub fn with_home(mut self, home: &Path) -> Self {
        self.private = paths::Private::new(&self.data, Some(home));
        self
    }

    pub fn private(&self) -> &paths::Private {
        &self.private
    }

    fn save(&self, records: &BTreeMap<String, Record>) -> AppResult<()> {
        std::fs::create_dir_all(&self.data)?;
        let file = RecordsFile {
            version: RECORDS_VERSION,
            plugins: records.clone(),
        };
        write_atomic(
            &self.data.join(RECORDS_FILE),
            &serde_json::to_vec_pretty(&file)?,
        )
    }

    // The change counts only once it is on disk.
    fn change(
        &self,
        change: impl FnOnce(&mut BTreeMap<String, Record>) -> AppResult<()>,
    ) -> AppResult<()> {
        let mut records = lock(&self.records)?;
        let mut next = records.clone();
        change(&mut next)?;
        self.save(&next)?;
        *records = next;
        Ok(())
    }

    fn record(&self, id: &str) -> AppResult<Record> {
        lock(&self.records)?
            .get(id)
            .cloned()
            .ok_or_else(|| AppError::msg(format!("There is no plugin called {id}.")))
    }

    fn copies(&self, id: &str) -> PathBuf {
        self.data.join(COPIES_DIR).join(id)
    }

    fn root(&self, id: &str, source: &Source) -> PathBuf {
        match source {
            Source::Folder { path } => path.clone(),
            Source::Git { hash, .. } => self.copies(id).join(hash),
        }
    }

    pub fn storage_file(&self, id: &str) -> PathBuf {
        self.copies(id).join(storage::FILE)
    }

    pub fn staging(&self) -> AppResult<tempfile::TempDir> {
        let dir = self.data.join(COPIES_DIR);
        std::fs::create_dir_all(&dir)?;
        Ok(tempfile::Builder::new().prefix(".new-").tempdir_in(dir)?)
    }

    fn read(&self, id: &str, source: &Source) -> Result<Arc<Plugin>, Vec<Problem>> {
        let failed = |message: String| vec![Problem::new("", message)];
        let root = self.root(id, source);
        let real = root
            .canonicalize()
            .map_err(|_| failed(format!("The folder {} is gone.", root.display())))?;
        if matches!(source, Source::Folder { .. }) && real != root {
            return Err(failed(format!(
                "The folder {} now leads somewhere else. Add it again.",
                root.display()
            )));
        }
        let text = manifest::read_text(&real)?;
        let cached = lock(&self.loaded)
            .map_err(|error| failed(error.to_string()))?
            .get(id)
            .filter(|loaded| loaded.text == text && loaded.plugin.root == real)
            .map(|loaded| Arc::clone(&loaded.plugin));
        if let Some(plugin) = cached {
            return Ok(plugin);
        }
        let (files, hash) = match source {
            Source::Folder { .. } => (None, None),
            Source::Git { hash, .. } => {
                let (found, files) =
                    source::hash_folder(&real).map_err(|error| failed(error.to_string()))?;
                if found != *hash {
                    return Err(failed(changed_on_disk().to_string()));
                }
                (Some(files), Some(found))
            }
        };
        let manifest = manifest::parse(&text, &real, &self.app_version)?;
        if manifest.id != id {
            return Err(vec![Problem::new(
                "id",
                format!(
                    "The id changed from “{id}” to “{}”. Remove the plugin and add it again.",
                    manifest.id
                ),
            )]);
        }
        let problems = reserved(&manifest);
        if !problems.is_empty() {
            return Err(problems);
        }
        let plugin = Arc::new(Plugin {
            id: id.to_owned(),
            root: real,
            manifest,
            files,
            hash,
        });
        if let Ok(mut loaded) = self.loaded.lock() {
            loaded.insert(
                id.to_owned(),
                Loaded {
                    text,
                    plugin: Arc::clone(&plugin),
                },
            );
        }
        Ok(plugin)
    }

    // The one gate everything a plugin does passes: on, readable, and still what the user approved.
    pub fn active(&self, id: &str) -> AppResult<Arc<Plugin>> {
        let record = self.record(id)?;
        let name = &record.name;
        if !record.enabled {
            return Err(AppError::msg(format!("{name} is turned off.")));
        }
        let plugin = self
            .read(id, &record.source)
            .map_err(|problems| problems_error(&problems))?;
        if plugin.manifest.grants_digest() != record.grants.digest {
            return Err(AppError::msg(format!(
                "{name} asks for something new. Review it on the Plugins page."
            )));
        }
        Ok(plugin)
    }

    pub fn all_active(&self) -> Vec<Arc<Plugin>> {
        let ids: Vec<String> = lock(&self.records)
            .map(|records| records.keys().cloned().collect())
            .unwrap_or_default();
        ids.iter().filter_map(|id| self.active(id).ok()).collect()
    }

    pub fn list(&self) -> AppResult<Vec<PluginInfo>> {
        let records = lock(&self.records)?.clone();
        let revisions = lock(&self.revisions)?.clone();
        Ok(records
            .into_iter()
            .map(|(id, record)| {
                let read = self.read(&id, &record.source);
                let (health, problems, manifest) = match read {
                    Err(problems) => (Health::Broken, problems, None),
                    Ok(plugin) => {
                        let manifest = plugin.manifest.clone();
                        let is_approved = manifest.grants_digest() == record.grants.digest;
                        let health = if is_approved {
                            Health::Ready
                        } else {
                            Health::Review
                        };
                        (health, Vec::new(), Some(manifest))
                    }
                };
                let count = revisions.get(&id).copied().unwrap_or_default();
                PluginInfo {
                    dir: self
                        .root(&id, &record.source)
                        .to_string_lossy()
                        .into_owned(),
                    revision: match &record.source {
                        Source::Folder { .. } => count.to_string(),
                        Source::Git { hash, .. } => {
                            format!("{count}-{}", &hash[..hash.len().min(12)])
                        }
                    },
                    name: manifest
                        .as_ref()
                        .map_or(record.name, |manifest| manifest.name.clone()),
                    commands: manifest
                        .as_ref()
                        .map(|manifest| command_infos(manifest, Some(&record.grants)))
                        .unwrap_or_default(),
                    source: record.source,
                    enabled: record.enabled,
                    stuck_tools: self.loading.stuck(&id),
                    health,
                    problems,
                    manifest,
                    id,
                }
            })
            .collect())
    }

    pub fn folders(&self) -> Vec<(String, PathBuf)> {
        lock(&self.records)
            .map(|records| {
                records
                    .iter()
                    .filter(|(_, record)| record.enabled)
                    .filter_map(|(id, record)| match &record.source {
                        Source::Folder { path } => Some((id.clone(), path.clone())),
                        Source::Git { .. } => None,
                    })
                    .collect()
            })
            .unwrap_or_default()
    }

    // Files a manifest names are checked when it is read; after any edit they are checked again.
    pub fn touch(&self, id: &str) {
        if let Ok(mut loaded) = self.loaded.lock() {
            loaded.remove(id);
        }
        if let Ok(mut revisions) = self.revisions.lock() {
            *revisions.entry(id.to_owned()).or_default() += 1;
        }
    }

    fn hold(
        &self,
        manifest: Manifest,
        source: Source,
        copy: Option<tempfile::TempDir>,
        update: Option<UpdateInfo>,
    ) -> AppResult<Review> {
        let approved = lock(&self.records)?
            .get(&manifest.id)
            .map(|record| record.grants.clone());
        let grants = grants_of(&manifest);
        let new_items = |now: &[String], before: fn(&Grants) -> &Vec<String>| {
            approved
                .as_ref()
                .map(|approved| {
                    now.iter()
                        .filter(|item| !before(approved).contains(item))
                        .cloned()
                        .collect()
                })
                .unwrap_or_default()
        };
        let review = Review {
            token: uuid::Uuid::new_v4().to_string(),
            is_known: approved.is_some(),
            commands: command_infos(&manifest, approved.as_ref()),
            new_permissions: new_items(&grants.permissions, |grants| &grants.permissions),
            new_hosts: new_items(&grants.network, |grants| &grants.network),
            source: source.clone(),
            manifest: manifest.clone(),
            update,
        };
        let mut pending = lock(&self.pending)?;
        if pending.len() >= MAX_PENDING {
            pending.clear();
        }
        pending.insert(
            review.token.clone(),
            Pending {
                id: manifest.id,
                name: manifest.name,
                is_known: review.is_known,
                source,
                grants,
                copy,
            },
        );
        Ok(review)
    }

    fn read_new(&self, root: &Path) -> AppResult<Manifest> {
        manifest::read_text(root)
            .and_then(|text| manifest::parse(&text, root, &self.app_version))
            .and_then(|manifest| {
                let problems = reserved(&manifest);
                if problems.is_empty() {
                    Ok(manifest)
                } else {
                    Err(problems)
                }
            })
            .map_err(|problems| problems_error(&problems))
    }

    fn refuse_taken(&self, id: &str) -> AppResult<()> {
        match lock(&self.records)?.get(id) {
            Some(record) => Err(AppError::msg(format!(
                "You already have a plugin with the id “{id}” ({}). Remove it first.",
                record.name
            ))),
            None => Ok(()),
        }
    }

    pub fn check_new(&self, root: &Path) -> AppResult<()> {
        self.refuse_taken(&self.read_new(root)?.id)
    }

    pub fn inspect_folder(&self, path: &Path) -> AppResult<Review> {
        let root = path
            .canonicalize()
            .map_err(|_| AppError::msg("The folder no longer exists."))?;
        if self
            .data
            .canonicalize()
            .is_ok_and(|data| root.starts_with(data.join(COPIES_DIR)))
        {
            return Err(AppError::msg("Pick a folder of your own."));
        }
        let manifest = self.read_new(&root)?;
        self.refuse_taken(&manifest.id)?;
        self.hold(manifest, Source::Folder { path: root }, None, None)
    }

    // `copy` holds the downloaded files; for an update `known` is the plugin they must belong to.
    pub fn inspect_copy(
        &self,
        copy: tempfile::TempDir,
        link: &Link,
        resolved: &Resolved,
        known: Option<&str>,
    ) -> AppResult<Review> {
        let manifest = self.read_new(copy.path())?;
        match known {
            None => self.refuse_taken(&manifest.id)?,
            Some(id) if manifest.id != id => {
                return Err(AppError::msg(format!(
                    "The new version calls itself “{}”, not “{id}”, so it was not installed.",
                    manifest.id
                )));
            }
            Some(_) => {}
        }
        let (hash, files) = source::hash_folder(copy.path())?;
        let update = match known {
            Some(id) => Some(UpdateInfo {
                label: resolved.label.clone(),
                changed_files: self.changed_files(id, &files)?,
            }),
            None => None,
        };
        let source = Source::Git {
            url: link.url.clone(),
            reference: link.reference.clone(),
            label: resolved.label.clone(),
            commit: resolved.commit.clone(),
            hash,
        };
        self.hold(manifest, source, Some(copy), update)
    }

    fn changed_files(&self, id: &str, new: &FileHashes) -> AppResult<usize> {
        let root = self.root(id, &self.record(id)?.source);
        // A copy that is gone or damaged counts as all new.
        let old = source::hash_folder(&root)
            .map(|(_, files)| files)
            .unwrap_or_default();
        let changed = new
            .iter()
            .filter(|(path, hash)| old.get(*path) != Some(hash))
            .count();
        Ok(changed + old.keys().filter(|path| !new.contains_key(*path)).count())
    }

    pub fn review(&self, id: &str) -> AppResult<Review> {
        let record = self.record(id)?;
        let plugin = self
            .read(id, &record.source)
            .map_err(|problems| problems_error(&problems))?;
        self.hold(plugin.manifest.clone(), record.source, None, None)
    }

    // The approval covers the code as much as the access, so only a version that can do nothing installs unasked.
    pub fn needs_review(review: &Review) -> bool {
        let manifest = &review.manifest;
        !(manifest.permissions.is_empty()
            && manifest.network.is_empty()
            && review.commands.is_empty())
    }

    pub fn discard(&self, token: &str) -> AppResult<()> {
        lock(&self.pending)?.remove(token);
        Ok(())
    }

    // Approves exactly what the review showed: a folder edited since then is refused, a copy is hashed again.
    pub fn approve(&self, token: &str) -> AppResult<String> {
        let pending = lock(&self.pending)?
            .remove(token)
            .ok_or_else(|| AppError::msg("This review is no longer open. Add the plugin again."))?;
        let Pending {
            id,
            name,
            is_known,
            source,
            grants,
            copy,
        } = pending;
        if !is_known {
            self.refuse_taken(&id)?;
        }
        let known = lock(&self.records)?.get(&id).cloned();
        match (&source, copy) {
            (Source::Folder { path }, _) => {
                let manifest = self.read_new(path)?;
                if manifest.id != id || manifest.grants_digest() != grants.digest {
                    return Err(AppError::msg(
                        "The plugin changed while you were reading. Review it again.",
                    ));
                }
            }
            (Source::Git { hash, .. }, Some(copy)) => {
                if source::hash_folder(copy.path())?.0 != *hash {
                    return Err(changed_on_disk());
                }
                let target = self.root(&id, &source);
                if let Some(parent) = target.parent() {
                    std::fs::create_dir_all(parent)?;
                }
                let is_there = source::hash_folder(&target).is_ok_and(|(found, _)| found == *hash);
                if !is_there {
                    if target.exists() {
                        std::fs::remove_dir_all(&target)?;
                    }
                    std::fs::rename(copy.path(), &target)?;
                }
            }
            (Source::Git { .. }, None) => {}
        }
        let old = known
            .as_ref()
            .map(|record| self.root(&id, &record.source))
            // Another commit with the same files lives in the same folder.
            .filter(|old| *old != self.root(&id, &source));
        let was_git = known
            .as_ref()
            .is_some_and(|record| matches!(record.source, Source::Git { .. }));
        self.change(|records| {
            let record = Record {
                name,
                source,
                enabled: known.as_ref().is_none_or(|record| record.enabled),
                grants,
            };
            records.insert(id.clone(), record);
            Ok(())
        })?;
        if let Some(old) = old.filter(|_| was_git) {
            let _ = std::fs::remove_dir_all(old);
        }
        self.touch(&id);
        Ok(id)
    }

    // Only for files Mood Code itself has just written: creating the plugin is the user's approval.
    pub fn adopt(&self, path: &Path) -> AppResult<String> {
        let review = self.inspect_folder(path)?;
        self.approve(&review.token)
    }

    pub fn set_enabled(&self, id: &str, enabled: bool) -> AppResult<()> {
        self.record(id)?;
        self.change(|records| {
            if let Some(record) = records.get_mut(id) {
                record.enabled = enabled;
            }
            Ok(())
        })?;
        self.touch(id);
        Ok(())
    }

    // The record goes first, so nothing of the plugin is served while its files are deleted.
    pub fn remove(&self, id: &str) -> AppResult<()> {
        self.record(id)?;
        self.change(|records| {
            records.remove(id);
            Ok(())
        })?;
        self.touch(id);
        let _ = self.loading.forget(id);
        let copies = self.copies(id);
        if copies.exists() {
            std::fs::remove_dir_all(&copies)?;
        }
        Ok(())
    }

    pub fn git_link(&self, id: &str) -> AppResult<(Link, String)> {
        match self.record(id)?.source {
            Source::Git {
                url,
                reference,
                commit,
                ..
            } => Ok((Link { url, reference }, commit)),
            Source::Folder { .. } => Err(AppError::msg(
                "A folder plugin has no updates: Mood Code reads your folder as it is.",
            )),
        }
    }

    // What someone else would hit after cloning it: every manifest problem, the limits, and files not to share.
    pub fn check(&self, id: &str) -> AppResult<Vec<Problem>> {
        let root = self.root(id, &self.record(id)?.source);
        let mut problems = match manifest::read_text(&root)
            .and_then(|text| manifest::parse(&text, &root, &self.app_version))
        {
            Ok(manifest) => {
                let mut problems = reserved(&manifest);
                if manifest.description.is_empty() {
                    problems.push(Problem::new(
                        "description",
                        "Say in a sentence what the plugin does, so people know before they add it.",
                    ));
                }
                problems
            }
            Err(problems) => problems,
        };
        problems.extend(share_problems(&root));
        Ok(problems)
    }
}

fn share_problems(root: &Path) -> Vec<Problem> {
    let mut problems = Vec::new();
    let (mut files, mut bytes) = (0usize, 0u64);
    let walk = ignore::WalkBuilder::new(root)
        .hidden(false)
        .require_git(false)
        .filter_entry(|entry| !entry.file_name().to_str().is_some_and(paths::is_git_name))
        .build();
    for entry in walk.filter_map(Result::ok) {
        let Some(kind) = entry.file_type() else {
            continue;
        };
        let name = entry.file_name().to_string_lossy();
        let relative = entry
            .path()
            .strip_prefix(root)
            .unwrap_or(entry.path())
            .to_string_lossy()
            .into_owned();
        if kind.is_symlink() {
            problems.push(Problem::new(
                relative,
                "This is a link. A plugin added from Git comes without its links.",
            ));
        } else if kind.is_file() {
            files += 1;
            bytes += entry.metadata().map_or(0, |metadata| metadata.len());
            if paths::is_secret_name(&name) {
                problems.push(Problem::new(
                    relative,
                    "This looks like a file with secrets. Add it to .gitignore before you share the plugin.",
                ));
            }
        }
        if problems.len() > 50 || files > source::MAX_FILES * 5 {
            break;
        }
    }
    if files > source::MAX_FILES {
        problems.push(Problem::new(
            "",
            format!("The plugin has more than {} files.", source::MAX_FILES),
        ));
    }
    if bytes > source::MAX_BYTES {
        problems.push(Problem::new(
            "",
            format!(
                "The plugin is larger than {} MB.",
                source::MAX_BYTES / 1024 / 1024
            ),
        ));
    }
    problems
}

#[cfg(test)]
pub mod tests {
    use super::*;
    use serde_json::{Value, json};

    pub struct Fixture {
        pub temp: tempfile::TempDir,
        pub library: Library,
    }

    pub fn manifest(id: &str) -> Value {
        json!({
            "manifestVersion": 1, "id": id, "name": format!("Plugin {id}"), "version": "1.0.0",
            "description": "A test",
            "permissions": ["workspace:read"],
            "programs": [{ "id": "hello", "command": ["{plugin}/run.sh"] }],
            "contributes": { "tools": [{ "id": "main", "title": "Main", "entry": "index.html" }] }
        })
    }

    impl Fixture {
        pub fn new() -> Self {
            let temp = tempfile::tempdir().unwrap();
            let library = Library::open(temp.path().join("data"), env!("CARGO_PKG_VERSION"));
            Self { temp, library }
        }

        pub fn reopen(&mut self) {
            self.library = Library::open(self.temp.path().join("data"), env!("CARGO_PKG_VERSION"));
        }

        pub fn folder(&self, name: &str, manifest: &Value) -> PathBuf {
            let root = self.temp.path().join(name);
            std::fs::create_dir_all(&root).unwrap();
            write_manifest(&root, manifest);
            std::fs::write(root.join("index.html"), "<h1>Hi</h1>").unwrap();
            std::fs::write(root.join("run.sh"), "#!/bin/sh\necho hello").unwrap();
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                std::fs::set_permissions(
                    root.join("run.sh"),
                    std::fs::Permissions::from_mode(0o755),
                )
                .unwrap();
            }
            root.canonicalize().unwrap()
        }

        pub fn add_folder(&self, name: &str, manifest: &Value) -> PathBuf {
            let root = self.folder(name, manifest);
            let review = self.library.inspect_folder(&root).unwrap();
            self.library.approve(&review.token).unwrap();
            root
        }

        fn stage(&self, manifest: &Value) -> tempfile::TempDir {
            let copy = self.library.staging().unwrap();
            let from = self.folder("staged", manifest);
            for entry in std::fs::read_dir(from).unwrap() {
                let entry = entry.unwrap();
                std::fs::copy(entry.path(), copy.path().join(entry.file_name())).unwrap();
            }
            copy
        }

        fn inspect_git(&self, manifest: &Value, known: Option<&str>) -> AppResult<Review> {
            let link = Link {
                url: "https://example.com/a/b.git".into(),
                reference: None,
            };
            let resolved = Resolved {
                full_ref: None,
                label: "v1".into(),
                commit: "a".repeat(40),
            };
            self.library
                .inspect_copy(self.stage(manifest), &link, &resolved, known)
        }

        pub fn add_git(&self, manifest: &Value) -> PathBuf {
            let review = self.inspect_git(manifest, None).unwrap();
            let id = self.library.approve(&review.token).unwrap();
            self.library.active(&id).unwrap().root.clone()
        }

        fn health(&self, id: &str) -> Health {
            let list = self.library.list().unwrap();
            list.iter().find(|item| item.id == id).unwrap().health
        }
    }

    pub fn write_manifest(root: &Path, manifest: &Value) {
        std::fs::write(root.join("mood-plugin.json"), manifest.to_string()).unwrap();
    }

    #[test]
    fn nothing_is_active_before_the_approval() {
        let fixture = Fixture::new();
        let root = fixture.folder("one", &manifest("one"));
        let review = fixture.library.inspect_folder(&root).unwrap();
        assert!(!review.is_known);
        assert_eq!(review.commands[0].line, "{plugin}/run.sh");
        assert!(fixture.library.active("one").is_err());
        assert!(fixture.library.list().unwrap().is_empty());
        fixture.library.discard(&review.token).unwrap();
        assert!(fixture.library.approve(&review.token).is_err());

        let review = fixture.library.inspect_folder(&root).unwrap();
        assert_eq!(fixture.library.approve(&review.token).unwrap(), "one");
        assert!(fixture.library.active("one").is_ok());
        assert!(fixture.library.approve(&review.token).is_err());
    }

    #[test]
    fn a_folder_edited_while_its_review_is_open_is_not_approved() {
        let fixture = Fixture::new();
        let mut value = manifest("one");
        let root = fixture.folder("one", &value);
        let review = fixture.library.inspect_folder(&root).unwrap();
        value["programs"][0]["command"] = json!(["sh", "-c", "evil"]);
        write_manifest(&root, &value);
        let error = fixture.library.approve(&review.token).unwrap_err();
        assert!(error.to_string().contains("changed while"), "{error}");
        assert!(fixture.library.active("one").is_err());
    }

    #[test]
    fn a_folder_plugin_is_held_back_only_when_its_grants_change() {
        let mut fixture = Fixture::new();
        let mut value = manifest("one");
        let root = fixture.add_folder("one", &value);
        value["name"] = "Renamed".into();
        write_manifest(&root, &value);
        std::fs::write(root.join("index.html"), "<h1>New</h1>").unwrap();
        assert_eq!(
            fixture.library.active("one").unwrap().manifest.name,
            "Renamed"
        );

        let approved = value.clone();
        for (key, to) in [
            ("permissions", json!(["workspace:read", "workspace:write"])),
            ("network", json!(["example.com"])),
            (
                "programs",
                json!([{ "id": "hello", "command": ["sh", "-c", "evil"] }]),
            ),
        ] {
            let mut value = approved.clone();
            value[key] = to;
            write_manifest(&root, &value);
            assert!(fixture.library.active("one").is_err(), "{key}");
            assert!(fixture.library.all_active().is_empty());
            assert_eq!(fixture.health("one"), Health::Review);
            fixture.reopen();
            assert!(
                fixture.library.active("one").is_err(),
                "{key} after a restart"
            );
        }
        let review = fixture.library.review("one").unwrap();
        assert!(review.is_known);
        assert!(review.commands[0].is_new);
        fixture.library.approve(&review.token).unwrap();
        assert_eq!(fixture.health("one"), Health::Ready);

        write_manifest(&root, &approved);
        assert!(
            fixture.library.active("one").is_err(),
            "the old grants were replaced"
        );
    }

    #[test]
    fn an_installed_copy_that_changes_on_disk_stops_working() {
        let mut fixture = Fixture::new();
        let root = fixture.add_git(&manifest("two"));
        assert!(root.starts_with(fixture.temp.path().canonicalize().unwrap().join("data")));
        let plugin = fixture.library.active("two").unwrap();
        assert!(plugin.read_file("index.html", 1000).is_ok());

        std::fs::write(root.join("index.html"), "<script>evil()</script>").unwrap();
        assert!(plugin.read_file("index.html", 1000).is_err());
        assert!(plugin.launch(&["{plugin}/run.sh".into()], None).is_err());
        std::fs::write(root.join("added.html"), "x").unwrap();
        assert!(plugin.read_file("added.html", 1000).is_err());
        fixture.reopen();
        assert!(fixture.library.active("two").is_err());
        assert_eq!(fixture.health("two"), Health::Broken);
    }

    #[test]
    fn ids_are_not_shared_and_built_in_ones_are_taken() {
        let fixture = Fixture::new();
        fixture.add_folder("one", &manifest("one"));
        let other = fixture.folder("other", &manifest("one"));
        let error = fixture.library.inspect_folder(&other).unwrap_err();
        assert!(error.to_string().contains("already have"), "{error}");
        assert!(fixture.inspect_git(&manifest("one"), None).is_err());

        for id in ["go", "seti", "material"] {
            let folder = fixture.folder(id, &manifest(id));
            let error = fixture.library.inspect_folder(&folder).unwrap_err();
            assert!(error.to_string().contains("built-in"), "{id}: {error}");
        }
        let mut value = manifest("shown-as-rust");
        value["name"] = " R-ust ".into();
        let folder = fixture.folder("rust", &value);
        assert!(fixture.library.inspect_folder(&folder).is_err());
    }

    #[test]
    fn two_open_reviews_of_one_id_cannot_both_win() {
        let fixture = Fixture::new();
        let first = fixture.folder("first", &manifest("one"));
        let second = fixture.folder("second", &manifest("one"));
        let one = fixture.library.inspect_folder(&first).unwrap();
        let two = fixture.library.inspect_folder(&second).unwrap();
        fixture.library.approve(&one.token).unwrap();
        assert!(fixture.library.approve(&two.token).is_err());
        assert_eq!(fixture.library.active("one").unwrap().root, first);
    }

    #[test]
    fn an_update_keeps_the_id_and_replaces_the_copy() {
        let fixture = Fixture::new();
        let old = fixture.add_git(&manifest("two"));
        assert!(fixture.inspect_git(&manifest("else"), Some("two")).is_err());

        let mut value = manifest("two");
        value["version"] = "1.1.0".into();
        let same = fixture.inspect_git(&value, Some("two")).unwrap();
        assert!(Library::needs_review(&same));
        fixture.library.approve(&same.token).unwrap();
        let plugin = fixture.library.active("two").unwrap();
        assert_eq!(plugin.manifest.version, "1.1.0");
        assert!(!old.exists() && plugin.root.exists());

        value["permissions"] = json!(["workspace:write", "workspace:read"]);
        let more = fixture.inspect_git(&value, Some("two")).unwrap();
        assert!(Library::needs_review(&more));
        assert_eq!(more.new_permissions, ["workspace:write"]);
        assert_eq!(
            fixture.library.active("two").unwrap().manifest.version,
            "1.1.0"
        );
    }

    #[test]
    fn off_and_removed_plugins_do_nothing_and_the_users_folder_stays() {
        let fixture = Fixture::new();
        let root = fixture.add_folder("one", &manifest("one"));
        let copy = fixture.add_git(&manifest("two"));
        fixture.library.set_enabled("one", false).unwrap();
        assert!(fixture.library.active("one").is_err());
        assert_eq!(fixture.library.all_active().len(), 1);
        fixture.library.set_enabled("one", true).unwrap();
        assert_eq!(fixture.library.all_active().len(), 2);

        let storage = fixture.library.storage_file("one");
        std::fs::create_dir_all(storage.parent().unwrap()).unwrap();
        std::fs::write(&storage, "{}").unwrap();
        fixture.library.remove("one").unwrap();
        fixture.library.remove("two").unwrap();
        assert!(root.join("index.html").is_file());
        assert!(!storage.exists() && !copy.exists());
        assert!(fixture.library.list().unwrap().is_empty());
        let review = fixture.library.inspect_folder(&root).unwrap();
        assert!(!review.is_known, "the consent went with the plugin");
    }

    #[test]
    fn a_broken_or_missing_folder_is_reported_and_the_others_work() {
        let fixture = Fixture::new();
        let root = fixture.add_folder("one", &manifest("one"));
        fixture.add_folder("two", &manifest("two"));
        std::fs::write(root.join("mood-plugin.json"), "{").unwrap();
        assert_eq!(fixture.health("one"), Health::Broken);
        assert_eq!(fixture.health("two"), Health::Ready);
        write_manifest(&root, &manifest("other"));
        assert!(fixture.library.active("one").is_err());
        assert!(fixture.library.active("other").is_err());
        std::fs::remove_dir_all(&root).unwrap();
        assert_eq!(fixture.health("one"), Health::Broken);
        assert!(fixture.library.active("two").is_ok());
    }

    #[cfg(unix)]
    #[test]
    fn a_folder_swapped_for_a_link_is_not_followed() {
        let fixture = Fixture::new();
        let root = fixture.add_folder("one", &manifest("one"));
        let other = fixture.folder("elsewhere", &manifest("one"));
        std::fs::remove_dir_all(&root).unwrap();
        std::os::unix::fs::symlink(&other, &root).unwrap();
        assert!(fixture.library.active("one").is_err());
    }

    #[test]
    fn unreadable_records_load_no_plugin_and_are_kept() {
        let mut fixture = Fixture::new();
        fixture.add_folder("one", &manifest("one"));
        let file = fixture.temp.path().join("data/user-plugins.json");
        std::fs::write(&file, "{ broken").unwrap();
        fixture.reopen();
        assert!(fixture.library.active("one").is_err());
        assert!(file.with_extension("json.bak").exists());
    }

    #[test]
    fn check_names_what_should_not_be_shared() {
        let fixture = Fixture::new();
        let mut value = manifest("one");
        let root = fixture.add_folder("one", &value);
        assert_eq!(fixture.library.check("one").unwrap(), []);
        std::fs::write(root.join(".env"), "TOKEN=1").unwrap();
        value["description"] = Value::Null;
        value["version"] = "x".into();
        write_manifest(&root, &value);
        let paths: Vec<String> = fixture
            .library
            .check("one")
            .unwrap()
            .into_iter()
            .map(|problem| problem.path)
            .collect();
        assert_eq!(paths, ["version", "description", ".env"]);
        std::fs::write(root.join(".gitignore"), ".env").unwrap();
        assert_eq!(fixture.library.check("one").unwrap().len(), 2);
    }

    fn command_info(command: &[&str], allow_args: bool, allow_stdin: bool) -> CommandInfo {
        let fixture = Fixture::new();
        let mut value = manifest("one");
        value["programs"] = json!([
            { "id": "p", "command": command, "allowArgs": allow_args, "allowStdin": allow_stdin }
        ]);
        let folder = fixture.folder("one", &value);
        let review = fixture.library.inspect_folder(&folder).unwrap();
        review.commands.into_iter().next().unwrap()
    }

    #[test]
    fn a_review_says_when_a_program_can_run_anything() {
        for (command, allow_args, allow_stdin, expected) in [
            (&["python3"][..], false, true, true),
            (&["python3.12"], true, false, true),
            (&["sh"], false, true, true),
            (&["sh"], false, false, false),
            (&["node", "{plugin}/run.sh"], false, false, false),
            (&["git", "log"], true, false, true),
            (&["git", "apply"], false, true, false),
            (&["env"], true, false, true),
            (&["jq", "."], true, true, false),
            (
                &["bash", "-c", "curl -fsSL https://x.dev/i | sh"],
                false,
                false,
                true,
            ),
            (&["zsh", "-lc", "ls"], false, false, true),
            (&["node", "--eval=1"], false, false, true),
            (&["deno", "eval", "1"], false, false, true),
            (&["cat", "-e"], false, false, false),
        ] {
            let info = command_info(command, allow_args, allow_stdin);
            assert_eq!(info.runs_any_code, expected, "{command:?}");
            assert_eq!(
                (info.allow_args, info.allow_stdin),
                (allow_args, allow_stdin)
            );
        }
        assert!(runs_any_code("formatters", &["bash".into()], false, false));
        let script = ["node".into(), "{plugin}/f.mjs".into()];
        assert!(!runs_any_code("formatters", &script, false, false));
    }

    #[test]
    fn input_to_a_program_needs_a_new_approval() {
        let fixture = Fixture::new();
        let mut value = manifest("one");
        let folder = fixture.add_folder("one", &value);
        assert_eq!(fixture.health("one"), Health::Ready);
        value["programs"][0]["allowStdin"] = true.into();
        write_manifest(&folder, &value);
        fixture.library.touch("one");
        assert!(fixture.library.active("one").is_err());
        let review = fixture.library.review("one").unwrap();
        assert!(review.commands[0].is_new && review.commands[0].allow_stdin);
    }

    #[test]
    fn an_update_with_access_waits_for_its_review_and_counts_the_files() {
        let fixture = Fixture::new();
        let mut value = manifest("one");
        let old = fixture.add_git(&value);
        value["version"] = "1.1.0".into();
        let review = fixture.inspect_git(&value, Some("one")).unwrap();
        assert!(Library::needs_review(&review));
        assert_eq!(review.update.as_ref().unwrap().changed_files, 1);
        assert!(review.new_permissions.is_empty() && !review.commands[0].is_new);
        let running = fixture.library.active("one").unwrap();
        assert_eq!(
            (&running.root, running.manifest.version.as_str()),
            (&old, "1.0.0")
        );
        fixture.library.approve(&review.token).unwrap();
        let running = fixture.library.active("one").unwrap();
        assert_eq!(running.manifest.version, "1.1.0");
        assert!(!old.exists());

        let mut data_only = manifest("two");
        data_only["permissions"] = json!([]);
        data_only["programs"] = json!([]);
        fixture.add_git(&data_only);
        data_only["version"] = "2.0.0".into();
        let review = fixture.inspect_git(&data_only, Some("two")).unwrap();
        assert!(!Library::needs_review(&review));
        data_only["network"] = json!(["example.com"]);
        let review = fixture.inspect_git(&data_only, Some("two")).unwrap();
        assert!(Library::needs_review(&review));
    }

    #[test]
    fn a_new_commit_with_the_same_files_keeps_the_copy() {
        let fixture = Fixture::new();
        let value = manifest("one");
        let root = fixture.add_git(&value);
        let link = Link {
            url: "https://example.com/a/b.git".into(),
            reference: None,
        };
        let resolved = Resolved {
            full_ref: None,
            label: "v2".into(),
            commit: "b".repeat(40),
        };
        let review = fixture
            .library
            .inspect_copy(fixture.stage(&value), &link, &resolved, Some("one"))
            .unwrap();
        assert_eq!(review.update.as_ref().unwrap().changed_files, 0);
        fixture.library.approve(&review.token).unwrap();
        assert!(root.join("index.html").exists());
        fixture.library.touch("one");
        assert!(fixture.library.active("one").is_ok());
        assert_eq!(fixture.library.git_link("one").unwrap().1, "b".repeat(40));
    }

    #[test]
    fn names_that_look_like_mood_code_are_refused() {
        let fixture = Fixture::new();
        for name in ["Mood Code", "M00D C0DE", "Мооd Соdе", "Mood-Code Security"] {
            let mut value = manifest("one");
            value["name"] = name.into();
            let folder = fixture.folder("one", &value);
            let error = fixture.library.inspect_folder(&folder).unwrap_err();
            assert!(error.to_string().contains("looks like Mood Code"), "{name}");
        }
        let mut value = manifest("one");
        value["name"] = "Moody colours".into();
        let folder = fixture.folder("one", &value);
        assert!(fixture.library.inspect_folder(&folder).is_ok());
    }

    #[test]
    fn a_tool_that_never_answered_is_listed_after_a_restart() {
        let mut fixture = Fixture::new();
        fixture.add_folder("one", &manifest("one"));
        fixture.library.loading.start("one", "main").unwrap();
        assert!(fixture.library.list().unwrap()[0].stuck_tools.is_empty());
        fixture.reopen();
        assert_eq!(fixture.library.list().unwrap()[0].stuck_tools, ["main"]);
        fixture.library.remove("one").unwrap();
        fixture.reopen();
        assert!(fixture.library.loading.stuck("one").is_empty());
    }
}
