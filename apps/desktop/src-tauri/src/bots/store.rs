use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::access::{self, AccessDraft, Asker, GithubChannel, Person};
use super::contents::{self, BotContents, NamedText};
use super::face::{self, Face};
use super::starter::StarterTrigger;
use super::triggers::{self, Proposal, TRIGGERS_MAX, Trigger, TriggerDraft};
use super::work;
use crate::agents::Access;
use crate::error::{AppError, AppResult};
use crate::memory::slugify;
use crate::workspace::fs::write_atomic;

pub const SOUL: &str = "SOUL.md";
pub const MEMORY: &str = "MEMORY.md";
pub const BOTS_FOLDER: &str = "bots";
pub const SKILLS_DIR: &str = "skills";
const MEMORY_DIR: &str = "memory";
const BACKUP_DIR: &str = ".backups";
const BACKUPS_KEPT: usize = 10;
const MANIFEST_VERSION: u32 = 1;
const NO_COMMITS: &str = "bots-without-commits.json";
pub const NAME_MAX_CHARS: usize = 40;
const HANDLE_MAX: usize = 32;
const FILE_CAP: usize = 256 * 1024;
const FOCUS_MAX_CHARS: usize = 1_000;

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct BotProject {
    pub id: String,
    pub name: String,
    pub path: String,
}

// A read-only turn the bot takes now and then to suggest work. `to_hour` is the first hour it no longer looks.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LookAround {
    pub enabled: bool,
    pub focus: String,
    pub every_hours: u8,
    pub weekdays_only: bool,
    pub from_hour: u8,
    pub to_hour: u8,
}

impl Default for LookAround {
    fn default() -> Self {
        Self {
            enabled: false,
            focus: String::new(),
            every_hours: 4,
            weekdays_only: true,
            from_hour: 8,
            to_hour: 20,
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub enum Notify {
    #[default]
    All,
    NeedsYou,
    None,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Bot {
    pub id: String,
    pub handle: String,
    pub name: String,
    pub instance_id: String,
    pub model: Option<String>,
    pub home_folder: String,
    pub projects: Vec<BotProject>,
    pub access_owner: Access,
    pub access_others_max: Access,
    pub paused: bool,
    pub created_at: i64,
    #[serde(default)]
    pub triggers: Vec<Trigger>,
    #[serde(default)]
    pub askers: Vec<Asker>,
    #[serde(default)]
    pub github: GithubChannel,
    #[serde(default)]
    pub open_reads: bool,
    // None on a bot from before faces: the web view picks one from its name.
    #[serde(default)]
    pub face: Option<Face>,
    #[serde(default)]
    pub look_around: LookAround,
    #[serde(default)]
    pub notify: Notify,
    #[serde(default)]
    pub starter_triggers: Vec<StarterTrigger>,
    #[serde(default, deserialize_with = "access::readable_people")]
    pub people: Vec<Person>,
    // Off: what it changed stays uncommitted in its worktree.
    #[serde(default = "yes")]
    pub commits_work: bool,
    // Triggers a newer version wrote, which go back into the file as they are.
    #[serde(skip)]
    pub kept_triggers: Vec<Value>,
}

fn yes() -> bool {
    true
}

// How a bot is written down. A version from before Linear and Slack refuses the whole file over a trigger it does not
// know, so those are beside the others, where it does not look.
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SavedBot {
    #[serde(flatten)]
    bot: Bot,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    service_triggers: Vec<Value>,
}

impl From<SavedBot> for Bot {
    fn from(saved: SavedBot) -> Self {
        let mut bot = saved.bot;
        for raw in saved.service_triggers {
            match Trigger::deserialize(&raw) {
                Ok(trigger) => bot.triggers.push(trigger),
                Err(error) => {
                    eprintln!("A trigger of the bot {} could not be read: {error}", bot.id);
                    bot.kept_triggers.push(raw);
                }
            }
        }
        bot
    }
}

impl TryFrom<Bot> for SavedBot {
    type Error = serde_json::Error;

    fn try_from(mut bot: Bot) -> Result<Self, Self::Error> {
        let (services, triggers): (Vec<Trigger>, Vec<Trigger>) = std::mem::take(&mut bot.triggers)
            .into_iter()
            .partition(|trigger| trigger.when.service().is_some());
        bot.triggers = triggers;
        let mut service_triggers = services
            .iter()
            .map(serde_json::to_value)
            .collect::<Result<Vec<_>, _>>()?;
        service_triggers.append(&mut bot.kept_triggers);
        Ok(Self {
            bot,
            service_triggers,
        })
    }
}

impl Bot {
    // What the owner always allowed was said about this agent, in these folders, with this access.
    pub fn works_like(&self, before: &Bot) -> bool {
        self.instance_id == before.instance_id
            && self.home_folder == before.home_folder
            && self.projects == before.projects
            && self.access_owner == before.access_owner
    }
}

#[derive(Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct BotSettings {
    pub name: String,
    // The name in Latin letters, which only the web view can make from another script.
    #[serde(default)]
    pub handle: Option<String>,
    pub instance_id: String,
    pub model: Option<String>,
    pub home_folder: String,
    pub projects: Vec<BotProject>,
    pub access_owner: Access,
    pub access_others_max: Access,
    pub face: Face,
    pub look_around: LookAround,
    pub notify: Notify,
    #[serde(default = "yes")]
    pub commits_work: bool,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct BotFile {
    pub name: String,
    pub path: String,
    pub lines: usize,
    pub title: Option<String>,
}

#[derive(Default)]
struct Manifest {
    version: u32,
    bots: Vec<Bot>,
}

#[derive(Serialize, Deserialize)]
struct SavedManifest {
    version: u32,
    bots: Vec<SavedBot>,
}

pub struct NewTrigger {
    pub id: String,
    pub draft: TriggerDraft,
    // The starter it was made from, which is done with then. Two starters may share a name, so it is the whole one.
    pub starter: Option<StarterTrigger>,
    pub proposal: Option<Proposal>,
}

pub struct BotStore {
    manifest: PathBuf,
    vault: PathBuf,
    home: PathBuf,
    scratch: PathBuf,
}

fn one_line_name(raw: &str) -> AppResult<String> {
    let name = raw.split_whitespace().collect::<Vec<_>>().join(" ");
    if name.is_empty() {
        return Err(AppError::msg("A bot needs a name"));
    }
    if name.chars().count() > NAME_MAX_CHARS {
        return Err(AppError::msg(format!(
            "A bot's name can have at most {NAME_MAX_CHARS} characters"
        )));
    }
    Ok(name)
}

fn base_handle(name: &str) -> String {
    match slugify(name, HANDLE_MAX) {
        slug if slug.is_empty() => "bot".into(),
        slug => slug,
    }
}

fn wanted_handle(handle: Option<&str>, name: &str) -> AppResult<String> {
    match handle {
        None => Ok(base_handle(name)),
        Some(handle) if !handle.is_empty() && slugify(handle, HANDLE_MAX) == handle => {
            Ok(handle.into())
        }
        Some(_) => Err(AppError::msg(
            "A handle has only the letters a to z, digits and single dashes",
        )),
    }
}

pub fn is_memory_name(name: &str) -> bool {
    name.strip_prefix("memory/")
        .and_then(|rest| rest.strip_suffix(".md"))
        .is_some_and(|stem| {
            !stem.is_empty()
                && !stem.starts_with('.')
                && stem
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
        })
}

fn skill_of(name: &str) -> Option<&str> {
    name.strip_prefix("skills/")
        .and_then(|rest| rest.strip_suffix("/SKILL.md"))
        .filter(|skill| contents::is_skill_name(skill))
}

// Only these names are bot files, so a path from the web view can never leave the bot's folder.
fn file_rel(name: &str) -> AppResult<PathBuf> {
    if name == SOUL || name == MEMORY || is_memory_name(name) || skill_of(name).is_some() {
        Ok(PathBuf::from(name))
    } else {
        Err(AppError::msg(format!(
            "{name} is not one of the bot's files"
        )))
    }
}

fn look_around(settings: LookAround) -> AppResult<LookAround> {
    if !(1..=24).contains(&settings.every_hours)
        || settings.to_hour > 24
        || settings.from_hour >= settings.to_hour
    {
        return Err(AppError::msg("Look around needs a start before its end"));
    }
    if settings.focus.chars().count() > FOCUS_MAX_CHARS {
        return Err(AppError::msg(format!(
            "What to look for can have at most {FOCUS_MAX_CHARS} characters"
        )));
    }
    Ok(settings)
}

fn memory_text(name: &str) -> String {
    format!("# Memory\n\nWhat {name} has learned. {name} adds to this file; keep it short.\n")
}

fn write_contents(folder: &Path, name: &str, contents: &BotContents) -> AppResult<()> {
    let write = |file: &str, text: &str| {
        let path = folder.join(file_rel(file)?);
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        write_atomic(&path, text.as_bytes())
    };
    std::fs::create_dir_all(folder.join(MEMORY_DIR))?;
    if contents.soul.trim().is_empty() {
        write(SOUL, &format!("# {name}\n\n"))?;
    } else {
        write(SOUL, &contents.soul)?;
    }
    write(MEMORY, &memory_text(name))?;
    for note in &contents.memory {
        write(&note.name, &note.text)?;
    }
    for skill in &contents.skills {
        write(&contents::skill_file(&skill.name), &skill.text)?;
    }
    Ok(())
}

fn file_title(text: &str) -> Option<String> {
    text.lines()
        .map(str::trim)
        .find(|line| !line.is_empty())
        .map(|line| line.trim_start_matches('#').trim().to_string())
        .filter(|line| !line.is_empty())
}

fn read_capped(path: &Path) -> AppResult<Option<String>> {
    match crate::system::guarded::read_to_string(path) {
        Ok(text) if text.len() > FILE_CAP => Err(AppError::msg("That file is too large to open")),
        Ok(text) => Ok(Some(text)),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error.into()),
    }
}

impl BotStore {
    pub fn new(manifest: PathBuf, vault: PathBuf, home: PathBuf, scratch: PathBuf) -> Self {
        Self {
            manifest,
            vault,
            home,
            scratch,
        }
    }

    // A manifest that cannot be read stops every change, so a broken file is never replaced by an empty list.
    fn load(&self) -> AppResult<Manifest> {
        match std::fs::read(&self.manifest) {
            Ok(bytes) => {
                let saved: SavedManifest = serde_json::from_slice(&bytes).map_err(|error| {
                    AppError::msg(format!(
                        "{} is unreadable: {error}",
                        self.manifest.display()
                    ))
                })?;
                let off = self.without_commits()?;
                let bots = saved.bots.into_iter().map(Bot::from).map(|mut bot| {
                    bot.commits_work &= !off.contains(&bot.id);
                    bot
                });
                Ok(Manifest {
                    version: saved.version,
                    bots: bots.collect(),
                })
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(Manifest {
                version: MANIFEST_VERSION,
                bots: Vec::new(),
            }),
            Err(error) => Err(error.into()),
        }
    }

    // A version from before this switch writes its own file without it, and "on" is what a missing one means. So
    // "off" is kept in a file that version does not know.
    fn without_commits(&self) -> AppResult<Vec<String>> {
        match std::fs::read(self.manifest.with_file_name(NO_COMMITS)) {
            Ok(bytes) => serde_json::from_slice(&bytes)
                .map_err(|error| AppError::msg(format!("{NO_COMMITS} is unreadable: {error}"))),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(Vec::new()),
            Err(error) => Err(error.into()),
        }
    }

    fn save(&self, manifest: &Manifest) -> AppResult<()> {
        if let Some(parent) = self.manifest.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let off: Vec<&String> = manifest
            .bots
            .iter()
            .filter(|bot| !bot.commits_work)
            .map(|bot| &bot.id)
            .collect();
        if self.without_commits()?.iter().ne(off.iter().copied()) {
            let path = self.manifest.with_file_name(NO_COMMITS);
            write_atomic(&path, &serde_json::to_vec(&off)?)?;
        }
        let bots = manifest.bots.iter().cloned().map(SavedBot::try_from);
        let saved = SavedManifest {
            version: manifest.version,
            bots: bots.collect::<Result<_, _>>()?,
        };
        write_atomic(&self.manifest, &serde_json::to_vec_pretty(&saved)?)
    }

    pub fn list(&self) -> AppResult<Vec<Bot>> {
        Ok(self.load()?.bots)
    }

    pub fn get(&self, id: &str) -> AppResult<Bot> {
        self.load()?
            .bots
            .into_iter()
            .find(|bot| bot.id == id)
            .ok_or_else(|| AppError::msg("That bot no longer exists"))
    }

    pub fn folder(&self, bot: &Bot) -> PathBuf {
        self.vault.join(BOTS_FOLDER).join(&bot.handle)
    }

    fn free_handle(&self, bots: &[Bot], base: &str, own_id: Option<&str>) -> String {
        (1..)
            .map(|n| {
                if n == 1 {
                    base.to_string()
                } else {
                    format!("{base}-{n}")
                }
            })
            .find(|handle| {
                let owner = bots.iter().find(|bot| &bot.handle == handle);
                match owner {
                    Some(bot) => Some(bot.id.as_str()) == own_id,
                    None => !self.vault.join(BOTS_FOLDER).join(handle).exists(),
                }
            })
            .expect("an unused handle")
    }

    fn home_path(&self, raw: &str) -> AppResult<PathBuf> {
        let raw = raw.trim();
        let path = match raw.strip_prefix('~') {
            Some("") => self.home.clone(),
            Some(rest) if rest.starts_with('/') => self.home.join(rest.trim_start_matches('/')),
            _ => PathBuf::from(raw),
        };
        if !path.is_absolute() {
            return Err(AppError::msg("The home folder must be a full path"));
        }
        Ok(path)
    }

    fn check(settings: &BotSettings) -> AppResult<String> {
        let name = one_line_name(&settings.name)?;
        if settings.instance_id.trim().is_empty() {
            return Err(AppError::msg("Pick the agent the bot runs on"));
        }
        if settings
            .projects
            .iter()
            .any(|project| !Path::new(&project.path).is_absolute())
        {
            return Err(AppError::msg(
                "A bot's projects must be folders on this Mac",
            ));
        }
        Ok(name)
    }

    pub fn create(
        &self,
        settings: BotSettings,
        contents: BotContents,
        id: String,
        now: i64,
    ) -> AppResult<Bot> {
        let name = Self::check(&settings)?;
        let picked_home = match settings.home_folder.trim() {
            "" => None,
            raw => Some(self.home_path(raw)?),
        };
        let contents = contents::checked(contents)?;
        let face = face::checked(settings.face)?;
        let look_around = look_around(settings.look_around)?;
        let mut manifest = self.load()?;
        let handle = self.free_handle(
            &manifest.bots,
            &wanted_handle(settings.handle.as_deref(), &name)?,
            None,
        );
        let home = picked_home.unwrap_or_else(|| self.scratch.join(&handle));
        let bot = Bot {
            id,
            handle,
            name,
            instance_id: settings.instance_id,
            model: settings.model,
            home_folder: home.to_string_lossy().into_owned(),
            projects: settings.projects,
            access_owner: settings.access_owner,
            access_others_max: settings.access_others_max,
            paused: false,
            created_at: now,
            triggers: Vec::new(),
            askers: Vec::new(),
            github: GithubChannel::default(),
            open_reads: false,
            face: Some(face),
            look_around,
            notify: settings.notify,
            starter_triggers: contents.triggers.clone(),
            people: Vec::new(),
            commits_work: settings.commits_work,
            kept_triggers: Vec::new(),
        };
        std::fs::create_dir_all(&home)?;
        let folder = self.folder(&bot);
        manifest.version = MANIFEST_VERSION;
        manifest.bots.push(bot.clone());
        let written =
            write_contents(&folder, &bot.name, &contents).and_then(|()| self.save(&manifest));
        if let Err(error) = written {
            // The handle was free, so this folder is only what was just written.
            let _ = std::fs::remove_dir_all(&folder);
            return Err(error);
        }
        Ok(bot)
    }

    // A new name brings a new handle, and the bot's folder moves with it.
    pub fn update(&self, id: &str, settings: BotSettings) -> AppResult<Bot> {
        let name = Self::check(&settings)?;
        let home = self.home_path(&settings.home_folder)?;
        let face = face::checked(settings.face)?;
        let look_around = look_around(settings.look_around)?;
        let mut manifest = self.load()?;
        let at = manifest
            .bots
            .iter()
            .position(|bot| bot.id == id)
            .ok_or_else(|| AppError::msg("That bot no longer exists"))?;
        let before = manifest.bots[at].clone();
        let handle = if one_line_name(&before.name)? == name {
            before.handle.clone()
        } else {
            self.free_handle(
                &manifest.bots,
                &wanted_handle(settings.handle.as_deref(), &name)?,
                Some(id),
            )
        };
        let bot = Bot {
            handle,
            name,
            // The owner said it about the agent the bot had.
            open_reads: before.open_reads && settings.instance_id == before.instance_id,
            instance_id: settings.instance_id,
            model: settings.model,
            home_folder: home.to_string_lossy().into_owned(),
            projects: settings.projects,
            access_owner: settings.access_owner,
            access_others_max: settings.access_others_max,
            askers: before
                .askers
                .iter()
                .map(|asker| Asker {
                    max_access: access::lower(asker.max_access, settings.access_others_max),
                    ..asker.clone()
                })
                .collect(),
            people: before
                .people
                .iter()
                .map(|person| Person {
                    max_access: access::lower(person.max_access, settings.access_others_max),
                    ..person.clone()
                })
                .collect(),
            face: Some(face),
            look_around,
            notify: settings.notify,
            commits_work: settings.commits_work,
            ..before.clone()
        };
        std::fs::create_dir_all(&home)?;
        if bot.handle != before.handle {
            let (from, to) = (self.folder(&before), self.folder(&bot));
            if from.exists() {
                std::fs::rename(&from, &to)?;
            }
        }
        manifest.bots[at] = bot.clone();
        self.save(&manifest)?;
        Ok(bot)
    }

    fn change_bot<T>(&self, id: &str, edit: impl FnOnce(&mut Bot) -> AppResult<T>) -> AppResult<T> {
        let mut manifest = self.load()?;
        let bot = manifest
            .bots
            .iter_mut()
            .find(|bot| bot.id == id)
            .ok_or_else(|| AppError::msg("That bot no longer exists"))?;
        let result = edit(bot)?;
        self.save(&manifest)?;
        Ok(result)
    }

    // Times that passed while the bot was paused never fire, so resuming restarts a schedule's count. What comes from
    // outside catches up from its cursors instead.
    pub fn set_paused(&self, id: &str, paused: bool, now: i64) -> AppResult<Bot> {
        self.change_bot(id, |bot| {
            if bot.paused && !paused {
                for trigger in bot
                    .triggers
                    .iter_mut()
                    .filter(|trigger| trigger.is_schedule())
                {
                    trigger.anchor_at = trigger.anchor_at.max(now);
                }
            }
            bot.paused = paused;
            Ok(bot.clone())
        })
    }

    pub fn save_access(&self, id: &str, draft: AccessDraft) -> AppResult<Bot> {
        self.change_bot(id, |bot| {
            let draft = access::checked(draft, bot.access_others_max)?;
            bot.askers = draft.askers;
            bot.people = draft.people;
            bot.github = draft.github;
            bot.open_reads = draft.open_reads;
            Ok(bot.clone())
        })
    }

    pub fn create_trigger(&self, bot_id: &str, new: NewTrigger, now: i64) -> AppResult<Trigger> {
        self.change_bot(bot_id, |bot| {
            let draft = triggers::checked(new.draft, &bot.projects)?;
            if bot.triggers.len() >= TRIGGERS_MAX {
                return Err(AppError::msg(format!(
                    "A bot can have at most {TRIGGERS_MAX} triggers"
                )));
            }
            if let Some(starter) = &new.starter
                && let Some(at) = bot.starter_triggers.iter().position(|open| open == starter)
            {
                bot.starter_triggers.remove(at);
            }
            let pull_requests_in = pull_requests_in(bot, &draft, None)?;
            let trigger = triggers::created(draft, new.proposal, pull_requests_in, new.id, now);
            bot.triggers.push(trigger.clone());
            Ok(trigger)
        })
    }

    pub fn update_trigger(
        &self,
        bot_id: &str,
        trigger_id: &str,
        draft: TriggerDraft,
        now: i64,
    ) -> AppResult<Trigger> {
        self.change_bot(bot_id, |bot| {
            let draft = triggers::checked(draft, &bot.projects)?;
            let before = trigger_slot(bot, trigger_id)?.clone();
            let pull_requests_in = pull_requests_in(bot, &draft, Some(&before))?;
            let slot = trigger_slot(bot, trigger_id)?;
            *slot = triggers::updated(&before, draft, pull_requests_in, now);
            Ok(slot.clone())
        })
    }

    // `read` is the trigger as the owner saw it on a phone, which may have changed on the way here.
    pub fn approve_trigger(
        &self,
        bot_id: &str,
        trigger_id: &str,
        read: Option<&Trigger>,
        now: i64,
    ) -> AppResult<Trigger> {
        self.change_bot(bot_id, |bot| {
            let slot = trigger_slot(bot, trigger_id)?;
            if read.is_some_and(|read| read != slot) {
                return Err(AppError::msg(
                    "That trigger changed since you read it. Read it again, then answer.",
                ));
            }
            *slot = triggers::approved(slot, now);
            Ok(slot.clone())
        })
    }

    pub fn drop_starter(&self, bot_id: &str, starter: &StarterTrigger) -> AppResult<Bot> {
        self.change_bot(bot_id, |bot| {
            if let Some(at) = bot.starter_triggers.iter().position(|open| open == starter) {
                bot.starter_triggers.remove(at);
            }
            Ok(bot.clone())
        })
    }

    pub fn set_trigger_enabled(
        &self,
        bot_id: &str,
        trigger_id: &str,
        enabled: bool,
        now: i64,
    ) -> AppResult<Trigger> {
        self.change_bot(bot_id, |bot| {
            let slot = trigger_slot(bot, trigger_id)?;
            *slot = triggers::with_enabled(slot, enabled, now);
            Ok(slot.clone())
        })
    }

    pub fn delete_trigger(&self, bot_id: &str, trigger_id: &str) -> AppResult<()> {
        self.change_bot(bot_id, |bot| {
            let before = bot.triggers.len();
            bot.triggers.retain(|trigger| trigger.id != trigger_id);
            if bot.triggers.len() == before {
                return Err(AppError::msg("That trigger no longer exists"));
            }
            Ok(())
        })
    }

    // `discard` gets the bot's folder (the app moves it to the Trash); the manifest changes only after it succeeds.
    pub fn delete(&self, id: &str, discard: impl FnOnce(&Path) -> AppResult<()>) -> AppResult<Bot> {
        let mut manifest = self.load()?;
        let at = manifest
            .bots
            .iter()
            .position(|bot| bot.id == id)
            .ok_or_else(|| AppError::msg("That bot no longer exists"))?;
        let folder = self.folder(&manifest.bots[at]);
        if folder.exists() {
            discard(&folder)?;
        }
        let bot = manifest.bots.remove(at);
        self.save(&manifest)?;
        Ok(bot)
    }

    // Puts a lost folder back: `from` is where the owner found it, and without it a new one starts empty.
    pub fn restore_folder(&self, id: &str, from: Option<&Path>) -> AppResult<Bot> {
        let bots = self.list()?;
        let bot = self.get(id)?;
        let folder = self.folder(&bot);
        if folder.exists() {
            return Err(AppError::msg("Its folder is there again"));
        }
        let Some(from) = from else {
            write_contents(&folder, &bot.name, &BotContents::default())?;
            return Ok(bot);
        };
        if !from.join(SOUL).is_file() {
            return Err(AppError::msg(format!(
                "That folder has no {SOUL}, so it is not a bot's"
            )));
        }
        let found = from.canonicalize()?;
        if let Some(other) = bots.iter().find(|other| {
            self.folder(other)
                .canonicalize()
                .is_ok_and(|path| path == found)
        }) {
            return Err(AppError::msg(format!(
                "That folder belongs to {}",
                other.name
            )));
        }
        if let Some(parent) = folder.parent() {
            std::fs::create_dir_all(parent)?;
        }
        std::fs::rename(&found, &folder)?;
        Ok(bot)
    }

    // None when the bot's folder is gone.
    pub fn files(&self, id: &str) -> AppResult<Option<Vec<BotFile>>> {
        let folder = self.folder(&self.get(id)?);
        if !folder.is_dir() {
            return Ok(None);
        }
        let mut names = vec![SOUL.to_string(), MEMORY.to_string()];
        let mut notes: Vec<String> = std::fs::read_dir(folder.join(MEMORY_DIR))
            .map(|entries| {
                entries
                    .flatten()
                    .filter(|entry| entry.file_type().is_ok_and(|kind| kind.is_file()))
                    .map(|entry| format!("memory/{}", entry.file_name().to_string_lossy()))
                    .filter(|name| file_rel(name).is_ok())
                    .collect()
            })
            .unwrap_or_default();
        notes.sort();
        names.extend(notes);
        names.extend(
            skill_names(&folder)
                .iter()
                .map(|skill| contents::skill_file(skill)),
        );
        let files = names
            .into_iter()
            .map(|name| {
                let path = folder.join(&name);
                let text = read_capped(&path).ok().flatten().unwrap_or_default();
                BotFile {
                    lines: text.lines().count(),
                    title: if skill_of(&name).is_some() {
                        contents::skill_description(&text).ok()
                    } else {
                        file_title(&text)
                    },
                    path: path.to_string_lossy().into_owned(),
                    name,
                }
            })
            .collect();
        Ok(Some(files))
    }

    pub fn read_file(&self, id: &str, name: &str) -> AppResult<String> {
        let path = self.folder(&self.get(id)?).join(file_rel(name)?);
        Ok(read_capped(&path)?.unwrap_or_default())
    }

    // `base` is the text the editor loaded; a file that changed on disk since then (the bot saving to its memory) is
    // refused instead of overwritten. The replaced text is kept in `.backups/`.
    pub fn write_file(
        &self,
        id: &str,
        name: &str,
        text: &str,
        base: Option<&str>,
        now: i64,
    ) -> AppResult<()> {
        if text.len() > FILE_CAP {
            return Err(AppError::msg("That file is too large to save"));
        }
        let folder = self.folder(&self.get(id)?);
        let path = folder.join(file_rel(name)?);
        let current = read_capped(&path)?;
        if let Some(skill) = skill_of(name) {
            if current.is_none() {
                return Err(AppError::msg(format!(
                    "{skill} is no longer one of its skills"
                )));
            }
            contents::check_skill(&NamedText {
                name: skill.into(),
                text: text.into(),
            })?;
        }
        if let Some(base) = base
            && current.as_deref().unwrap_or_default() != base
        {
            return Err(AppError::msg(format!("{name} changed on disk")));
        }
        if current.as_deref() == Some(text) {
            return Ok(());
        }
        if let Some(previous) = current.filter(|previous| !previous.is_empty()) {
            backup(&folder, name, &previous, now)?;
        }
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        write_atomic(&path, text.as_bytes())
    }

    pub fn add_skill(&self, id: &str, skill: &NamedText) -> AppResult<()> {
        contents::check_skill(skill)?;
        let name = &skill.name;
        let folder = self.folder(&self.get(id)?);
        let path = folder.join(file_rel(&contents::skill_file(name))?);
        if skill_names(&folder).len() >= contents::SKILLS_MAX {
            return Err(AppError::msg(format!(
                "A bot can have at most {} skills",
                contents::SKILLS_MAX
            )));
        }
        std::fs::create_dir_all(folder.join(SKILLS_DIR))?;
        std::fs::create_dir(folder.join(SKILLS_DIR).join(name)).map_err(|error| {
            if error.kind() == std::io::ErrorKind::AlreadyExists {
                AppError::msg(format!("It already has a skill named {name}"))
            } else {
                error.into()
            }
        })?;
        write_atomic(&path, skill.text.as_bytes())
    }

    pub fn remove_skill(
        &self,
        id: &str,
        name: &str,
        discard: impl FnOnce(&Path) -> AppResult<()>,
    ) -> AppResult<()> {
        if !contents::is_skill_name(name) {
            return Err(AppError::msg(format!("“{name}” is not a skill name")));
        }
        let folder = self.folder(&self.get(id)?).join(SKILLS_DIR).join(name);
        if std::fs::symlink_metadata(&folder).is_err() {
            return Ok(());
        }
        discard(&folder)
    }

    // Everything a share could hold; the owner picks from it, and only what they saw is written.
    pub fn contents(&self, id: &str) -> AppResult<(Bot, BotContents)> {
        let bot = self.get(id)?;
        let mut contents = BotContents {
            triggers: bot.starter_triggers.clone(),
            ..BotContents::default()
        };
        let Some(files) = self.files(id)? else {
            return Err(AppError::msg(format!(
                "{}'s folder is gone, so there is nothing to export",
                bot.name
            )));
        };
        for file in files {
            let text = self.read_file(id, &file.name)?;
            if file.name == SOUL {
                contents.soul = text;
            } else if let Some(skill) = skill_of(&file.name) {
                contents.skills.push(NamedText {
                    name: skill.into(),
                    text,
                });
            } else {
                contents.memory.push(NamedText {
                    name: file.name,
                    text,
                });
            }
        }
        Ok((bot, contents))
    }
}

// Links are left out, so a skill's text always comes from the bot's own folder.
pub fn skill_names(folder: &Path) -> Vec<String> {
    let mut names: Vec<String> = std::fs::read_dir(folder.join(SKILLS_DIR))
        .map(|entries| {
            entries
                .flatten()
                .filter(|entry| entry.file_type().is_ok_and(|kind| kind.is_dir()))
                .map(|entry| entry.file_name().to_string_lossy().into_owned())
                .filter(|name| {
                    contents::is_skill_name(name)
                        && std::fs::symlink_metadata(folder.join(contents::skill_file(name)))
                            .is_ok_and(|meta| meta.is_file())
                })
                .collect()
        })
        .unwrap_or_default();
    names.sort();
    names
}

// The repository stays the one the owner turned it on for, until they turn it off and on or pick another project.
fn pull_requests_in(
    bot: &Bot,
    draft: &TriggerDraft,
    before: Option<&Trigger>,
) -> AppResult<Option<String>> {
    if !draft.opens_pull_requests {
        return Ok(None);
    }
    let known = before
        .filter(|before| before.work_in == draft.work_in)
        .and_then(|before| before.pull_requests_in.clone());
    if known.is_some() || !bot.commits_work {
        return Ok(known);
    }
    let found = repository_of(bot, draft.work_in.project_id())?;
    if draft.pull_requests_in.as_ref() != Some(&found) {
        return Err(AppError::msg(format!(
            "The project’s repository on GitHub is {found}. Look at it beside the switch, and save again."
        )));
    }
    Ok(Some(found))
}

pub fn repository_of(bot: &Bot, project_id: Option<&str>) -> AppResult<String> {
    let project = project_id
        .and_then(|id| bot.projects.iter().find(|project| project.id == id))
        .ok_or_else(|| AppError::msg("That project is no longer one of the bot's"))?;
    work::github_repo_of(Path::new(&project.path))
}

fn trigger_slot<'a>(bot: &'a mut Bot, trigger_id: &str) -> AppResult<&'a mut Trigger> {
    bot.triggers
        .iter_mut()
        .find(|trigger| trigger.id == trigger_id)
        .ok_or_else(|| AppError::msg("That trigger no longer exists"))
}

fn backup(folder: &Path, name: &str, text: &str, now: i64) -> AppResult<()> {
    let dir = folder.join(BACKUP_DIR);
    std::fs::create_dir_all(&dir)?;
    let stem = name.replace('/', "__");
    write_atomic(&dir.join(format!("{stem}.{now}")), text.as_bytes())?;
    let prefix = format!("{stem}.");
    let mut kept: Vec<(i64, PathBuf)> = std::fs::read_dir(&dir)?
        .flatten()
        .filter_map(|entry| {
            let file = entry.file_name().to_string_lossy().into_owned();
            let at = file.strip_prefix(&prefix)?.parse().ok()?;
            Some((at, entry.path()))
        })
        .collect();
    kept.sort_by_key(|(at, _)| std::cmp::Reverse(*at));
    for (_, old) in kept.into_iter().skip(BACKUPS_KEPT) {
        std::fs::remove_file(old)?;
    }
    Ok(())
}

pub fn purpose(soul_text: &str) -> Option<String> {
    soul_text
        .lines()
        .map(str::trim)
        .find(|line| !line.is_empty() && !line.starts_with('#'))
        .map(|line| line.chars().take(160).collect())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::automation::github::events::GithubEvent;
    use crate::automation::repeat::Repeat;
    use crate::bots::contents::skill;
    use crate::bots::face::{FaceCharacter, FaceColor};
    use crate::bots::starter::{StarterEvent, StarterWhen};
    use crate::bots::triggers::{Overlap, Proposal, TriggerWhen, WorkIn};

    struct Fixture {
        _dir: tempfile::TempDir,
        store: BotStore,
        root: PathBuf,
    }

    fn fixture() -> Fixture {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().to_path_buf();
        let store = BotStore::new(
            root.join("data/bots.json"),
            root.join("vault"),
            root.join("home"),
            root.join("own/bots"),
        );
        Fixture {
            _dir: dir,
            store,
            root,
        }
    }

    fn settings(name: &str) -> BotSettings {
        BotSettings {
            name: name.into(),
            handle: None,
            instance_id: "claude:default".into(),
            model: Some("opus".into()),
            home_folder: format!("~/.mood-code/bots/{}", base_handle(name)),
            projects: vec![BotProject {
                id: "p1".into(),
                name: "cors".into(),
                path: "/work/cors".into(),
            }],
            access_owner: Access::Auto,
            access_others_max: Access::Supervised,
            face: Face::Drawn {
                character: FaceCharacter::Calm,
                color: FaceColor::Green,
            },
            look_around: LookAround::default(),
            notify: Notify::All,
            commits_work: true,
        }
    }

    fn contents() -> BotContents {
        BotContents {
            soul: "# Moss\n\nReviews pull requests on cors.\n".into(),
            skills: vec![skill("ci-triage")],
            triggers: vec![],
            memory: vec![],
        }
    }

    fn blank() -> BotContents {
        BotContents::default()
    }

    #[test]
    fn what_was_always_allowed_ends_when_the_bot_works_differently() {
        let store = fixture().store;
        let bot = store
            .create(settings("Moss"), BotContents::default(), "b1".into(), 1)
            .unwrap();
        let after = |change: fn(&mut BotSettings)| {
            let mut next = settings("Moss");
            change(&mut next);
            store.update("b1", next).unwrap()
        };
        assert!(after(|next| next.name = "Fern".into()).works_like(&bot));
        assert!(after(|next| next.notify = Notify::None).works_like(&bot));
        assert!(!after(|next| next.access_owner = Access::Supervised).works_like(&bot));
        assert!(!after(|next| next.instance_id = "codex:default".into()).works_like(&bot));
        assert!(!after(|next| next.projects.clear()).works_like(&bot));
        assert!(!after(|next| next.home_folder = "~/elsewhere".into()).works_like(&bot));
    }

    #[test]
    fn create_writes_the_soul_memory_and_manifest() {
        let f = fixture();
        let bot = f
            .store
            .create(settings("  Moss "), contents(), "b1".into(), 7)
            .unwrap();
        assert_eq!(bot.name, "Moss");
        assert_eq!(bot.handle, "moss");
        assert_eq!(
            bot.home_folder,
            f.root.join("home/.mood-code/bots/moss").to_string_lossy()
        );
        assert!(f.root.join("home/.mood-code/bots/moss").is_dir());
        let folder = f.root.join("vault/bots/moss");
        let soul = std::fs::read_to_string(folder.join(SOUL)).unwrap();
        assert!(soul.starts_with("# Moss\n"));
        assert!(soul.contains("cors"));
        assert!(folder.join(MEMORY).is_file());
        assert!(folder.join("memory").is_dir());
        assert_eq!(f.store.list().unwrap(), vec![bot.clone()]);
        assert_eq!(f.store.get("b1").unwrap(), bot);
        let second = f
            .store
            .create(settings("moss"), blank(), "b2".into(), 8)
            .unwrap();
        assert_eq!(second.handle, "moss-2");
        assert_eq!(
            purpose(&std::fs::read_to_string(f.root.join("vault/bots/moss-2/SOUL.md")).unwrap()),
            None
        );
    }

    #[test]
    fn a_bot_without_a_home_folder_gets_one_in_this_apps_own_folder() {
        let f = fixture();
        let unset = || BotSettings {
            home_folder: String::new(),
            ..settings("Moss")
        };
        for (id, handle) in [("b1", "moss"), ("b2", "moss-2")] {
            let bot = f.store.create(unset(), blank(), id.into(), 1).unwrap();
            let home = f.root.join("own/bots").join(handle);
            assert_eq!(bot.home_folder, home.to_string_lossy());
            assert!(home.is_dir());
        }
        assert!(f.store.update("b1", unset()).is_err());
        assert!(!f.root.join("home").exists());
    }

    #[test]
    fn create_refuses_bad_input() {
        let f = fixture();
        let empty = BotSettings {
            name: "   ".into(),
            ..settings("x")
        };
        assert!(f.store.create(empty, contents(), "b".into(), 0).is_err());
        let relative = BotSettings {
            home_folder: "bots/x".into(),
            ..settings("x")
        };
        assert!(f.store.create(relative, contents(), "b".into(), 0).is_err());
        let long = settings(&"a".repeat(NAME_MAX_CHARS + 1));
        assert!(f.store.create(long, contents(), "b".into(), 0).is_err());
        assert!(f.store.list().unwrap().is_empty());
    }

    #[test]
    fn rename_moves_the_folder_and_keeps_the_files() {
        let f = fixture();
        f.store
            .create(settings("Moss"), contents(), "b1".into(), 1)
            .unwrap();
        f.store
            .write_file("b1", MEMORY, "# Memory\n\n- likes tests\n", None, 2)
            .unwrap();
        let renamed = f.store.update("b1", settings("Fern Bot")).unwrap();
        assert_eq!(renamed.handle, "fern-bot");
        assert!(!f.root.join("vault/bots/moss").exists());
        assert_eq!(
            f.store.read_file("b1", MEMORY).unwrap(),
            "# Memory\n\n- likes tests\n"
        );
        let same = f
            .store
            .update(
                "b1",
                BotSettings {
                    access_owner: Access::Full,
                    ..settings("Fern Bot")
                },
            )
            .unwrap();
        assert_eq!(same.handle, "fern-bot");
        assert_eq!(same.access_owner, Access::Full);
        assert_eq!(same.created_at, 1);
        assert!(f.store.update("nope", settings("x")).is_err());
    }

    #[test]
    fn a_handle_can_differ_from_the_name() {
        let f = fixture();
        let named = |name: &str, handle: &str| BotSettings {
            handle: Some(handle.into()),
            ..settings(name)
        };
        let create = |id: &str, settings| f.store.create(settings, blank(), id.into(), 1);
        let bot = create("b1", named("Туслах", "tuslakh")).unwrap();
        assert_eq!(
            (bot.name.as_str(), bot.handle.as_str()),
            ("Туслах", "tuslakh")
        );
        assert_eq!(
            create("b2", named("Туслах", "tuslakh")).unwrap().handle,
            "tuslakh-2"
        );
        for bad in ["", "../x", "Moss", "a--b", "-a", "бот"] {
            assert!(create("b3", named("Moss", bad)).is_err(), "{bad}");
        }
        let kept = f.store.update("b1", named("Туслах", "other")).unwrap();
        assert_eq!(kept.handle, "tuslakh");
        let renamed = f.store.update("b1", named("Нохой", "nokhoi")).unwrap();
        assert_eq!(renamed.handle, "nokhoi");
    }

    #[test]
    fn a_lost_folder_is_said_and_can_come_back() {
        let f = fixture();
        f.store
            .create(settings("Moss"), contents(), "b1".into(), 1)
            .unwrap();
        f.store
            .create(settings("Fern"), blank(), "b2".into(), 1)
            .unwrap();
        let folder = f.root.join("vault/bots/moss");
        let elsewhere = f.root.join("elsewhere");
        assert!(f.store.restore_folder("b1", None).is_err());
        std::fs::rename(&folder, &elsewhere).unwrap();

        assert!(f.store.files("b1").unwrap().is_none());
        assert!(f.store.contents("b1").is_err());
        assert!(!folder.exists());

        std::fs::create_dir(f.root.join("photos")).unwrap();
        for wrong in ["photos", "nowhere", "vault/bots/fern"] {
            let from = f.root.join(wrong);
            assert!(
                f.store.restore_folder("b1", Some(&from)).is_err(),
                "{wrong}"
            );
        }
        assert!(f.root.join("vault/bots/fern/SOUL.md").is_file());

        f.store.restore_folder("b1", Some(&elsewhere)).unwrap();
        assert_eq!(f.store.read_file("b1", SOUL).unwrap(), contents().soul);
        assert!(!elsewhere.exists());

        std::fs::remove_dir_all(&folder).unwrap();
        f.store.restore_folder("b1", None).unwrap();
        assert_eq!(f.store.read_file("b1", SOUL).unwrap(), "# Moss\n\n");
    }

    #[test]
    fn delete_discards_the_folder_then_the_entry() {
        let f = fixture();
        f.store
            .create(settings("Moss"), contents(), "b1".into(), 1)
            .unwrap();
        let failed = f
            .store
            .delete("b1", |_| Err(AppError::msg("Trash unavailable")));
        assert!(failed.is_err());
        assert_eq!(f.store.list().unwrap().len(), 1);
        let removed = f
            .store
            .delete("b1", |folder| Ok(std::fs::remove_dir_all(folder)?))
            .unwrap();
        assert_eq!(removed.id, "b1");
        assert!(f.store.list().unwrap().is_empty());
        assert!(!f.root.join("vault/bots/moss").exists());
        assert!(f.root.join("home/.mood-code/bots/moss").exists());
    }

    #[test]
    fn soul_and_memory_round_trip_with_backups() {
        let f = fixture();
        f.store
            .create(settings("Moss"), contents(), "b1".into(), 1)
            .unwrap();
        let first = f.store.read_file("b1", SOUL).unwrap();
        f.store
            .write_file("b1", SOUL, "# Moss\n\nNew soul.\n", Some(&first), 100)
            .unwrap();
        assert_eq!(
            f.store.read_file("b1", SOUL).unwrap(),
            "# Moss\n\nNew soul.\n"
        );
        let backups = f.root.join("vault/bots/moss/.backups");
        assert_eq!(
            std::fs::read_to_string(backups.join("SOUL.md.100")).unwrap(),
            first
        );
        f.store
            .write_file("b1", "memory/cors.md", "# Notes on cors\n", None, 101)
            .unwrap();
        let files = f.store.files("b1").unwrap().unwrap();
        let names: Vec<&str> = files.iter().map(|file| file.name.as_str()).collect();
        assert_eq!(
            names,
            vec![SOUL, MEMORY, "memory/cors.md", "skills/ci-triage/SKILL.md"]
        );
        assert_eq!(files[3].title.as_deref(), Some("How to ci-triage."));
        assert_eq!(files[2].title.as_deref(), Some("Notes on cors"));
        assert_eq!(files[0].lines, 3);
    }

    #[test]
    fn a_file_changed_on_disk_is_not_overwritten() {
        let f = fixture();
        f.store
            .create(settings("Moss"), contents(), "b1".into(), 1)
            .unwrap();
        let loaded = f.store.read_file("b1", MEMORY).unwrap();
        f.store
            .write_file("b1", MEMORY, "the bot saved this", None, 2)
            .unwrap();
        let refused = f
            .store
            .write_file("b1", MEMORY, "my edit", Some(&loaded), 3)
            .unwrap_err();
        assert!(refused.to_string().contains("changed on disk"));
        assert_eq!(
            f.store.read_file("b1", MEMORY).unwrap(),
            "the bot saved this"
        );
    }

    #[test]
    fn backups_keep_only_the_newest() {
        let f = fixture();
        f.store
            .create(settings("Moss"), contents(), "b1".into(), 1)
            .unwrap();
        for at in 0..(BACKUPS_KEPT as i64 + 5) {
            f.store
                .write_file("b1", SOUL, &format!("version {at}"), None, 1_000 + at)
                .unwrap();
        }
        let count = std::fs::read_dir(f.root.join("vault/bots/moss/.backups"))
            .unwrap()
            .count();
        assert_eq!(count, BACKUPS_KEPT);
    }

    #[test]
    fn only_bot_files_can_be_named() {
        assert!(file_rel("SOUL.md").is_ok());
        assert!(file_rel("memory/ci-notes.md").is_ok());
        assert!(file_rel("skills/ci-triage/SKILL.md").is_ok());
        for bad in [
            "../SOUL.md",
            "memory/../../x.md",
            "memory/.hidden.md",
            "memory/a/b.md",
            "notes.md",
            "memory/x.txt",
            "/etc/passwd",
            "skills/../SOUL.md/SKILL.md",
            "skills/a/b/SKILL.md",
            "skills/a/other.md",
            "skills//SKILL.md",
        ] {
            assert!(file_rel(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn an_unreadable_manifest_stops_changes() {
        let f = fixture();
        std::fs::create_dir_all(f.root.join("data")).unwrap();
        std::fs::write(f.root.join("data/bots.json"), "{not json").unwrap();
        assert!(
            f.store
                .create(settings("Moss"), contents(), "b1".into(), 1)
                .is_err()
        );
        assert_eq!(
            std::fs::read_to_string(f.root.join("data/bots.json")).unwrap(),
            "{not json"
        );
    }

    fn trigger_draft(name: &str) -> TriggerDraft {
        TriggerDraft {
            name: name.into(),
            when: TriggerWhen::Schedule {
                repeat: Repeat::Weekdays { hour: 9, minute: 0 },
            },
            prompt: "Triage new issues.".into(),
            work_in: WorkIn::Chat,
            access: Access::Supervised,
            enabled: true,
            overlap: Overlap::Skip,
            retries: 0,
            opens_pull_requests: false,
            pull_requests_in: None,
        }
    }

    fn new_trigger(name: &str, id: String) -> NewTrigger {
        NewTrigger {
            id,
            draft: trigger_draft(name),
            starter: None,
            proposal: None,
        }
    }

    #[test]
    fn a_manifest_from_before_triggers_reads_with_none() {
        let f = fixture();
        std::fs::create_dir_all(f.root.join("data")).unwrap();
        std::fs::write(
            f.root.join("data/bots.json"),
            r#"{"version":1,"bots":[{"id":"b1","handle":"moss","name":"Moss","instanceId":"claude:default",
                "model":null,"homeFolder":"/h/moss","projects":[],"accessOwner":"auto",
                "accessOthersMax":"supervised","paused":false,"createdAt":1}]}"#,
        )
        .unwrap();
        let bot = f.store.get("b1").unwrap();
        assert!(bot.triggers.is_empty());
        assert!(bot.askers.is_empty());
        assert_eq!(bot.github, GithubChannel::default());
        assert_eq!(bot.face, None);
        assert_eq!(bot.look_around, LookAround::default());
        assert_eq!(bot.notify, Notify::All);
        assert!(bot.starter_triggers.is_empty());
        assert!(bot.people.is_empty() && bot.commits_work);
    }

    #[test]
    fn pull_requests_go_only_to_the_repository_the_owner_saw() {
        use crate::jobs::repo::testing::repo_line;
        let f = fixture();
        let path = f.root.join("cors");
        std::fs::create_dir(&path).unwrap();
        repo_line(&path, &["init", "-q"]);
        let point_to = |name: &str| {
            let url = format!("https://github.com/{name}.git");
            repo_line(&path, &["config", "remote.origin.url", &url]);
        };
        point_to("rs/cors");
        let mut bot = settings("Moss");
        bot.commits_work = true;
        bot.projects = vec![BotProject {
            id: "p1".into(),
            name: "cors".into(),
            path: path.to_string_lossy().into_owned(),
        }];
        f.store.create(bot, contents(), "b1".into(), 1).unwrap();
        let opens = |id: &str, seen: Option<&str>| {
            let mut new = new_trigger("Fix", id.into());
            new.draft.work_in = WorkIn::Worktree {
                project_id: "p1".into(),
            };
            new.draft.opens_pull_requests = true;
            new.draft.pull_requests_in = seen.map(str::to_string);
            new
        };
        let make = |new| f.store.create_trigger("b1", new, 10);
        assert!(make(opens("t0", None)).is_err());
        assert!(make(opens("t0", Some("evil/cors"))).is_err());
        let made = make(opens("t1", Some("rs/cors"))).unwrap();
        assert_eq!(made.pull_requests_in.as_deref(), Some("rs/cors"));
        // It stays there, whatever the project says later.
        point_to("evil/cors");
        let draft = opens("t1", Some("evil/cors")).draft;
        let kept = f.store.update_trigger("b1", "t1", draft, 20).unwrap();
        assert_eq!(kept.pull_requests_in.as_deref(), Some("rs/cors"));
    }

    #[test]
    fn a_trigger_of_a_service_does_not_cost_an_older_app_the_bot() {
        let f = fixture();
        f.store
            .create(settings("Moss"), contents(), "b1".into(), 1)
            .unwrap();
        f.store
            .create_trigger("b1", new_trigger("Triage", "t1".into()), 10)
            .unwrap();
        let mut in_slack = new_trigger("Asked", "t2".into());
        in_slack.draft.when = TriggerWhen::Slack {
            channels: vec![triggers::Spot {
                id: "C1ENG".into(),
                name: "eng".into(),
            }],
        };
        f.store.create_trigger("b1", in_slack, 10).unwrap();
        let path = f.root.join("data/bots.json");
        let read = || serde_json::from_slice::<Value>(&std::fs::read(&path).unwrap()).unwrap();
        let mut file = read();
        // An older app refuses the whole file for a kind it doesn't know in this list.
        let kinds: Vec<_> = file["bots"][0]["triggers"]
            .as_array()
            .unwrap()
            .iter()
            .map(|trigger| trigger["when"]["type"].as_str().unwrap().to_string())
            .collect();
        assert_eq!(kinds, ["schedule"]);
        assert_eq!(f.store.get("b1").unwrap().triggers.len(), 2);

        let newer = serde_json::json!({ "id": "t3", "when": { "type": "telepathy" } });
        let later = file["bots"][0]["serviceTriggers"].as_array_mut().unwrap();
        later.push(newer.clone());
        std::fs::write(&path, file.to_string()).unwrap();
        assert_eq!(f.store.get("b1").unwrap().triggers.len(), 2);
        f.store.update("b1", settings("Moss")).unwrap();
        let kept = read()["bots"][0]["serviceTriggers"].clone();
        assert!(kept.as_array().unwrap().contains(&newer));
    }

    #[test]
    fn a_bot_that_does_not_commit_stays_so_after_an_older_app_wrote_the_file() {
        let f = fixture();
        let quiet = || BotSettings {
            commits_work: false,
            ..settings("Moss")
        };
        f.store.create(quiet(), contents(), "b1".into(), 1).unwrap();
        let path = f.root.join("data/bots.json");
        let mut file: Value = serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
        let known = file["bots"][0].as_object_mut().unwrap();
        known.remove("commitsWork").unwrap();
        std::fs::write(&path, file.to_string()).unwrap();
        assert!(!f.store.get("b1").unwrap().commits_work);
        f.store.update("b1", settings("Moss")).unwrap();
        assert!(f.store.get("b1").unwrap().commits_work);
        f.store.update("b1", quiet()).unwrap();
        assert!(!f.store.get("b1").unwrap().commits_work);
    }

    #[test]
    fn a_failed_create_leaves_no_folder_behind() {
        let f = fixture();
        std::fs::create_dir_all(f.root.join("data/bots.json.d")).unwrap();
        let store = BotStore::new(
            f.root.join("data"),
            f.root.join("vault"),
            f.root.join("home"),
            f.root.join("own/bots"),
        );
        assert!(
            store
                .create(settings("Moss"), contents(), "b1".into(), 1)
                .is_err()
        );
        let bad_skill = BotContents {
            skills: vec![skill("../escape")],
            ..contents()
        };
        assert!(
            f.store
                .create(settings("Moss"), bad_skill, "b1".into(), 1)
                .is_err()
        );
        assert!(!f.root.join("vault/bots/moss").exists());
        assert!(f.store.list().unwrap().is_empty());
    }

    #[test]
    fn a_bot_takes_at_most_30_skills() {
        let f = fixture();
        f.store
            .create(settings("Moss"), blank(), "b1".into(), 0)
            .unwrap();
        for at in 0..contents::SKILLS_MAX {
            f.store.add_skill("b1", &skill(&format!("s{at}"))).unwrap();
        }
        let error = f.store.add_skill("b1", &skill("one-more")).unwrap_err();
        assert!(error.to_string().contains("at most 30 skills"));
        assert!(f.store.contents("b1").unwrap().1.skills.len() == contents::SKILLS_MAX);
    }

    #[test]
    fn skills_are_added_edited_and_removed() {
        let f = fixture();
        f.store
            .create(settings("Moss"), contents(), "b1".into(), 1)
            .unwrap();
        f.store.add_skill("b1", &skill("review")).unwrap();
        let taken = f.store.add_skill("b1", &skill("review")).unwrap_err();
        assert!(taken.to_string().contains("already"));
        assert!(f.store.add_skill("b1", &skill("../review")).is_err());
        let file = "skills/review/SKILL.md";
        let edited = "---\ndescription: Reviews.\n---\nNew\n";
        f.store
            .write_file("b1", file, edited, Some(&skill("review").text), 5)
            .unwrap();
        assert_eq!(f.store.read_file("b1", file).unwrap(), edited);
        assert!(
            f.store
                .write_file("b1", file, "no front matter", None, 6)
                .is_err()
        );
        assert!(
            f.store
                .write_file("b1", "skills/new/SKILL.md", edited, None, 6)
                .is_err()
        );
        assert!(f.store.remove_skill("b1", "../memory", |_| Ok(())).is_err());
        f.store
            .remove_skill("b1", "review", |folder| {
                Ok(std::fs::remove_dir_all(folder)?)
            })
            .unwrap();
        assert_eq!(skill_names(&f.root.join("vault/bots/moss")), ["ci-triage"]);
    }

    #[cfg(unix)]
    #[test]
    fn a_linked_skill_is_not_one_of_its_skills() {
        let f = fixture();
        f.store
            .create(settings("Moss"), contents(), "b1".into(), 1)
            .unwrap();
        let skills = f.root.join("vault/bots/moss/skills");
        std::os::unix::fs::symlink(f.root.join("home"), skills.join("linked")).unwrap();
        std::fs::create_dir(skills.join("half")).unwrap();
        std::os::unix::fs::symlink("/etc/hosts", skills.join("half/SKILL.md")).unwrap();
        assert_eq!(skill_names(&f.root.join("vault/bots/moss")), ["ci-triage"]);
    }

    #[test]
    fn a_share_starts_from_everything_the_bot_has() {
        let f = fixture();
        f.store
            .create(settings("Moss"), contents(), "b1".into(), 1)
            .unwrap();
        let (bot, shared) = f.store.contents("b1").unwrap();
        assert_eq!(bot.id, "b1");
        assert_eq!(shared.soul, contents().soul);
        assert_eq!(shared.skills, contents().skills);
        assert_eq!(shared.memory[0].name, MEMORY);
    }

    #[test]
    fn look_around_needs_hours_that_exist() {
        let with = |edit: fn(&mut LookAround)| {
            let mut settings = LookAround::default();
            edit(&mut settings);
            look_around(settings)
        };
        assert!(with(|_| ()).is_ok());
        assert!(with(|look| look.from_hour = 20).is_err());
        assert!(with(|look| look.to_hour = 25).is_err());
        assert!(with(|look| look.every_hours = 0).is_err());
        assert!(with(|look| look.focus = "x".repeat(FOCUS_MAX_CHARS + 1)).is_err());
    }

    #[test]
    fn who_can_ask_is_saved_and_capped_when_others_access_drops() {
        use crate::bots::access::Channel;
        let f = fixture();
        f.store
            .create(
                BotSettings {
                    access_others_max: Access::Auto,
                    ..settings("Moss")
                },
                contents(),
                "b1".into(),
                1,
            )
            .unwrap();
        let saved = f
            .store
            .save_access(
                "b1",
                AccessDraft {
                    people: vec![],
                    open_reads: true,
                    askers: vec![Asker {
                        login: "ana-k".into(),
                        channels: vec![Channel::Github],
                        max_access: Access::Auto,
                        can_ask_for: "Code changes".into(),
                    }],
                    github: GithubChannel {
                        enabled: true,
                        repos: vec!["rs/cors".into()],
                        ..GithubChannel::default()
                    },
                },
            )
            .unwrap();
        assert_eq!(saved.askers[0].max_access, Access::Auto);
        assert_eq!(f.store.get("b1").unwrap().github.repos, vec!["rs/cors"]);
        let lowered = f.store.update("b1", settings("Moss")).unwrap();
        assert_eq!(lowered.askers[0].max_access, Access::Supervised);
        assert!(lowered.github.enabled && lowered.open_reads);
        let other_agent = BotSettings {
            instance_id: "gemini:default".into(),
            ..settings("Moss")
        };
        assert!(!f.store.update("b1", other_agent).unwrap().open_reads);
        let refused = f.store.save_access(
            "b1",
            AccessDraft {
                people: vec![],
                open_reads: true,
                askers: vec![],
                github: GithubChannel {
                    enabled: true,
                    repos: vec!["not a repo".into()],
                    ..GithubChannel::default()
                },
            },
        );
        assert!(refused.is_err());
        assert_eq!(f.store.get("b1").unwrap().github.repos, vec!["rs/cors"]);
    }

    #[test]
    fn triggers_are_saved_toggled_and_deleted_in_the_manifest() {
        let f = fixture();
        f.store
            .create(settings("Moss"), contents(), "b1".into(), 1)
            .unwrap();
        let made = f
            .store
            .create_trigger("b1", new_trigger("Triage", "t1".into()), 10)
            .unwrap();
        assert_eq!((made.id.as_str(), made.anchor_at), ("t1", 10));
        let renamed = f
            .store
            .update_trigger("b1", "t1", trigger_draft("Morning triage"), 20)
            .unwrap();
        assert_eq!((renamed.id.as_str(), renamed.anchor_at), ("t1", 10));
        assert!(
            f.store
                .update_trigger("b1", "nope", trigger_draft("x"), 20)
                .is_err()
        );
        f.store.set_trigger_enabled("b1", "t1", false, 30).unwrap();
        let resumed = f.store.set_trigger_enabled("b1", "t1", true, 40).unwrap();
        assert_eq!(resumed.anchor_at, 40);
        let bot = f.store.update("b1", settings("Moss")).unwrap();
        assert_eq!(bot.triggers.len(), 1);
        f.store.delete_trigger("b1", "t1").unwrap();
        assert!(f.store.get("b1").unwrap().triggers.is_empty());
        assert!(f.store.delete_trigger("b1", "t1").is_err());
    }

    #[test]
    fn approving_a_trigger_that_changed_since_it_was_read_is_refused() {
        let f = fixture();
        f.store
            .create(settings("Moss"), contents(), "b1".into(), 1)
            .unwrap();
        let read = f
            .store
            .create_trigger(
                "b1",
                NewTrigger {
                    proposal: Some(Proposal {
                        by: "ana-k".into(),
                        cap: Access::Supervised,
                    }),
                    ..new_trigger("Triage", "t1".into())
                },
                10,
            )
            .unwrap();
        let changed = TriggerDraft {
            prompt: "Push to main.".into(),
            ..trigger_draft("Triage")
        };
        let now = f.store.update_trigger("b1", "t1", changed, 20).unwrap();
        assert!(
            f.store
                .approve_trigger("b1", "t1", Some(&read), 30)
                .is_err()
        );
        assert!(f.store.get("b1").unwrap().triggers[0].proposal.is_some());
        let approved = f.store.approve_trigger("b1", "t1", Some(&now), 30).unwrap();
        assert_eq!(approved.proposal, None);
    }

    #[test]
    fn resuming_a_bot_restarts_its_triggers() {
        let f = fixture();
        f.store
            .create(settings("Moss"), contents(), "b1".into(), 1)
            .unwrap();
        f.store
            .create_trigger("b1", new_trigger("Triage", "t1".into()), 10)
            .unwrap();
        f.store.set_paused("b1", true, 20).unwrap();
        assert_eq!(f.store.get("b1").unwrap().triggers[0].anchor_at, 10);
        f.store.set_paused("b1", false, 30).unwrap();
        assert_eq!(f.store.get("b1").unwrap().triggers[0].anchor_at, 30);
        f.store.set_paused("b1", false, 40).unwrap();
        assert_eq!(f.store.get("b1").unwrap().triggers[0].anchor_at, 30);
    }

    #[test]
    fn resuming_a_bot_leaves_its_github_triggers_where_they_were() {
        let f = fixture();
        f.store
            .create(settings("Moss"), contents(), "b1".into(), 1)
            .unwrap();
        let mut new = new_trigger("CI", "t1".into());
        new.draft.when = TriggerWhen::Github {
            event: GithubEvent::CiFailed,
            repos: vec!["rs/cors".into()],
            filters: vec![],
        };
        f.store.create_trigger("b1", new, 10).unwrap();
        f.store.set_paused("b1", true, 20).unwrap();
        f.store.set_paused("b1", false, 30).unwrap();
        assert_eq!(f.store.get("b1").unwrap().triggers[0].anchor_at, 10);
    }

    #[test]
    fn a_starter_is_done_with_once_its_own_trigger_is_made() {
        let f = fixture();
        let starter = |event| StarterTrigger {
            name: "Watch".into(),
            when: StarterWhen::Github { event },
            prompt: "Look.".into(),
        };
        let (issues, pulls) = (
            starter(StarterEvent::IssueOpened),
            starter(StarterEvent::PullRequestOpened),
        );
        let contents = BotContents {
            triggers: vec![issues.clone(), pulls.clone()],
            ..contents()
        };
        f.store
            .create(settings("Moss"), contents, "b1".into(), 1)
            .unwrap();
        f.store
            .create_trigger("b1", new_trigger("Watch", "t1".into()), 10)
            .unwrap();
        assert_eq!(f.store.get("b1").unwrap().starter_triggers.len(), 2);
        let made = NewTrigger {
            starter: Some(pulls),
            ..new_trigger("Pull requests", "t2".into())
        };
        f.store.create_trigger("b1", made, 20).unwrap();
        assert_eq!(
            f.store.get("b1").unwrap().starter_triggers,
            vec![issues.clone()]
        );
        f.store.drop_starter("b1", &issues).unwrap();
        assert!(f.store.get("b1").unwrap().starter_triggers.is_empty());
    }

    #[test]
    fn a_bot_has_a_trigger_cap() {
        let f = fixture();
        f.store
            .create(settings("Moss"), contents(), "b1".into(), 1)
            .unwrap();
        for n in 0..TRIGGERS_MAX {
            f.store
                .create_trigger("b1", new_trigger("T", format!("t{n}")), 1)
                .unwrap();
        }
        assert!(
            f.store
                .create_trigger("b1", new_trigger("T", "over".into()), 1)
                .is_err()
        );
    }

    #[test]
    fn purpose_is_the_first_line_of_prose() {
        assert_eq!(
            purpose("# Moss\n\nReviews pull requests.\n\n## How").as_deref(),
            Some("Reviews pull requests.")
        );
        assert_eq!(purpose("# Moss\n\n## How\n"), None);
    }
}
