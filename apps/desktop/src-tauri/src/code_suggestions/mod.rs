mod address;
mod clean;
mod providers;
mod secrets;

use std::collections::{BTreeMap, HashMap};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard, OnceLock, PoisonError};
use std::time::{Duration, Instant};

use mood_protocol::handshake::Zeroizing;
use serde::{Deserialize, Serialize};
use tauri::{State, WebviewWindow};
use tokio::sync::oneshot;

use crate::error::{AppError, AppResult, blocking};
use crate::system::keys::{KeyName, KeyStore, store_for};
use address::Address;
use providers::Prompt;

const BEFORE_MAX_CHARS: usize = 6_000;
const AFTER_MAX_CHARS: usize = 2_000;
const CONNECT_TIMEOUT: Duration = Duration::from_secs(5);
const TIMEOUT: Duration = Duration::from_secs(30);
// Which providers have a key and for which address, so a look at the settings does not open the keychain.
const RECORD: &str = "code-suggestions.json";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Provider {
    Openai,
    Anthropic,
    Openrouter,
    Mistral,
    Ollama,
    OpenaiCompatible,
    AnthropicCompatible,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Setup {
    provider: Provider,
    address: Option<String>,
    model: String,
    effort: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Question {
    setup: Setup,
    path: String,
    before: String,
    after: String,
    off_folders: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Failure {
    NoKey,
    // The system did not hand the key out, such as after a click on Deny.
    KeyUnreadable { message: String },
    KeyRefused { message: Option<String> },
    NotFound { message: Option<String> },
    TooMany { message: Option<String> },
    NoContact { message: String },
    TimedOut,
    Refused { message: String },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum HeldBack {
    File,
    Secret,
    Project,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Answer {
    Text { text: String, ms: u64 },
    Nothing { ms: u64 },
    HeldBack { why: HeldBack },
    Cancelled,
    Failed { failure: Failure },
}

#[derive(Debug, Clone, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Models {
    Models { models: Vec<String> },
    Failed { failure: Failure },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedKey {
    provider: Provider,
    origin: String,
}

struct Key {
    origin: String,
    value: Zeroizing<String>,
}

type Running = HashMap<(String, u64), oneshot::Sender<()>>;

#[derive(Default)]
struct Shared {
    dir: OnceLock<PathBuf>,
    // The keychain can ask the user on every read, so a key is read once.
    keys: Mutex<HashMap<Provider, Arc<Key>>>,
    // By window too, since each window counts its own requests.
    running: Mutex<Running>,
}

#[derive(Default, Clone)]
pub struct CodeSuggestions(Arc<Shared>);

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

impl Provider {
    fn key_name(self) -> Option<KeyName> {
        let (account, file, what) = match self {
            Self::Openai => ("openai", "suggestions-openai-key", "the OpenAI key"),
            Self::Anthropic => (
                "anthropic",
                "suggestions-anthropic-key",
                "the Anthropic key",
            ),
            Self::Openrouter => (
                "openrouter",
                "suggestions-openrouter-key",
                "the OpenRouter key",
            ),
            Self::Mistral => ("mistral", "suggestions-mistral-key", "the Mistral key"),
            Self::OpenaiCompatible => (
                "other-openai",
                "suggestions-other-openai-key",
                "the key of the other OpenAI-compatible provider",
            ),
            Self::AnthropicCompatible => (
                "other-anthropic",
                "suggestions-other-anthropic-key",
                "the key of the other Anthropic-compatible provider",
            ),
            Self::Ollama => return None,
        };
        Some(KeyName {
            service: "Mood Code suggestions",
            account,
            file,
            what,
        })
    }

    // The two others can be a server that asks for no key, such as one on this computer.
    fn needs_key(self) -> bool {
        !matches!(
            self,
            Self::Ollama | Self::OpenaiCompatible | Self::AnthropicCompatible
        )
    }
}

impl Shared {
    fn dir(&self) -> AppResult<&Path> {
        self.dir
            .get()
            .map(PathBuf::as_path)
            .ok_or_else(|| AppError::msg("Mood Code is still starting."))
    }

    fn store(&self, provider: Provider) -> AppResult<KeyStore> {
        let name = provider
            .key_name()
            .ok_or_else(|| AppError::msg("This provider needs no key."))?;
        Ok(store_for(self.dir()?, name))
    }

    fn record(&self) -> AppResult<BTreeMap<Provider, String>> {
        match std::fs::read(self.dir()?.join(RECORD)) {
            Ok(bytes) => Ok(serde_json::from_slice(&bytes).unwrap_or_default()),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(BTreeMap::new()),
            Err(error) => Err(error.into()),
        }
    }

    fn change_record(&self, change: impl FnOnce(&mut BTreeMap<Provider, String>)) -> AppResult<()> {
        let mut record = self.record()?;
        change(&mut record);
        let path = self.dir()?.join(RECORD);
        crate::workspace::fs::write_atomic(&path, &serde_json::to_vec_pretty(&record)?)
    }

    fn save_key(&self, provider: Provider, address: &Address, key: &str) -> AppResult<()> {
        let key = key.trim();
        if key.is_empty() || key.chars().any(|c| c.is_control() || c.is_whitespace()) {
            return Err(AppError::msg("This does not look like an API key."));
        }
        let mut keys = lock(&self.keys);
        // The address stands beside the key, so no other one ever gets it, whatever the window asks for.
        let origin = address.origin();
        let stored = Zeroizing::new(format!("{origin}\n{key}"));
        self.store(provider)?.write(&stored)?;
        keys.remove(&provider);
        self.change_record(|record| {
            record.insert(provider, origin);
        })
    }

    fn remove_key(&self, provider: Provider) -> AppResult<()> {
        let mut keys = lock(&self.keys);
        self.store(provider)?.delete()?;
        keys.remove(&provider);
        self.change_record(|record| {
            record.remove(&provider);
        })
    }

    fn key(&self, provider: Provider) -> AppResult<Option<Arc<Key>>> {
        if provider.key_name().is_none() {
            return Ok(None);
        }
        let mut keys = lock(&self.keys);
        if let Some(key) = keys.get(&provider) {
            return Ok(Some(Arc::clone(key)));
        }
        let Some(stored) = self.store(provider)?.read()? else {
            return Ok(None);
        };
        let Some((origin, value)) = stored.split_once('\n') else {
            return Ok(None);
        };
        let key = Arc::new(Key {
            origin: origin.to_owned(),
            value: Zeroizing::new(value.to_owned()),
        });
        keys.insert(provider, Arc::clone(&key));
        Ok(Some(key))
    }
}

impl CodeSuggestions {
    pub fn init(&self, dir: PathBuf) {
        let _ = self.0.dir.set(dir);
    }

    async fn on_disk<T: Send + 'static>(
        &self,
        work: impl FnOnce(&Shared) -> AppResult<T> + Send + 'static,
    ) -> AppResult<T> {
        let shared = Arc::clone(&self.0);
        blocking(move || work(&shared)).await
    }

    async fn key_for(
        &self,
        provider: Provider,
        address: &Address,
    ) -> Result<Option<Arc<Key>>, Failure> {
        let key = self
            .on_disk(move |shared| shared.key(provider))
            .await
            .map_err(|error| Failure::KeyUnreadable {
                message: error.to_string(),
            })?
            .filter(|key| key.origin == address.origin());
        if key.is_none() && provider.needs_key() {
            return Err(Failure::NoKey);
        }
        Ok(key)
    }

    async fn ask(&self, setup: &Setup, prompt: &Prompt<'_>) -> Result<String, Failure> {
        let address = Address::of(setup.provider, setup.address.as_deref())?;
        let key = self.key_for(setup.provider, &address).await?;
        let key = key.as_ref().map(|key| key.value.as_str());
        providers::ask(setup, &address, key, prompt).await
    }

    async fn models(
        &self,
        provider: Provider,
        address: Option<&str>,
    ) -> Result<Vec<String>, Failure> {
        let address = Address::of(provider, address)?;
        let key = self.key_for(provider, &address).await?;
        providers::models(
            provider,
            &address,
            key.as_ref().map(|key| key.value.as_str()),
        )
        .await
    }

    async fn suggest(&self, setup: &Setup, path: &str, before: &str, after: &str) -> Answer {
        let name = Path::new(path)
            .file_name()
            .map(|name| name.to_string_lossy().into_owned())
            .unwrap_or_default();
        if secrets::is_secret_file(&name) {
            return Answer::HeldBack {
                why: HeldBack::File,
            };
        }
        let before = last_chars(before, BEFORE_MAX_CHARS);
        let after = first_chars(after, AFTER_MAX_CHARS);
        // Together, as a key can have the cursor inside.
        if secrets::holds_secret(&name, &format!("{before}{after}")) {
            return Answer::HeldBack {
                why: HeldBack::Secret,
            };
        }
        let started = Instant::now();
        let prompt = Prompt {
            name: &name,
            before,
            after,
        };
        let asked = self.ask(setup, &prompt).await;
        let ms = u64::try_from(started.elapsed().as_millis()).unwrap_or(u64::MAX);
        match asked {
            Ok(text) => {
                let text = clean::insertion(&text, before, after);
                if text.trim().is_empty() {
                    Answer::Nothing { ms }
                } else {
                    Answer::Text { text, ms }
                }
            }
            Err(failure) => Answer::Failed { failure },
        }
    }
}

async fn is_in_off_project(path: &str, off_folders: Vec<String>) -> bool {
    if off_folders.is_empty() {
        return false;
    }
    let path = path.to_owned();
    blocking(move || Ok(crate::memory::is_in_repository_of(&path, &off_folders)))
        .await
        .unwrap_or(true)
}

fn first_chars(text: &str, count: usize) -> &str {
    text.char_indices()
        .nth(count)
        .map_or(text, |(end, _)| &text[..end])
}

fn last_chars(text: &str, count: usize) -> &str {
    let Some(last) = count.checked_sub(1) else {
        return "";
    };
    text.char_indices()
        .rev()
        .nth(last)
        .map_or(text, |(start, _)| &text[start..])
}

#[tauri::command]
pub async fn code_suggestion_keys(
    suggestions: State<'_, CodeSuggestions>,
) -> AppResult<Vec<SavedKey>> {
    let record = suggestions.on_disk(Shared::record).await?;
    Ok(record
        .into_iter()
        .map(|(provider, origin)| SavedKey { provider, origin })
        .collect())
}

// Keys only ever go this way. No command, event or error hands one back.
#[tauri::command]
pub async fn code_suggestion_key_save(
    suggestions: State<'_, CodeSuggestions>,
    provider: Provider,
    address: Option<String>,
    key: String,
) -> AppResult<()> {
    let key = Zeroizing::new(key);
    let address = Address::of(provider, address.as_deref()).map_err(|failure| match failure {
        Failure::Refused { message } => AppError::msg(message),
        _ => AppError::msg("This address cannot be used."),
    })?;
    suggestions
        .on_disk(move |shared| shared.save_key(provider, &address, &key))
        .await
}

#[tauri::command]
pub async fn code_suggestion_key_remove(
    suggestions: State<'_, CodeSuggestions>,
    provider: Provider,
) -> AppResult<()> {
    suggestions
        .on_disk(move |shared| shared.remove_key(provider))
        .await
}

#[tauri::command]
pub async fn code_suggestion_models(
    suggestions: State<'_, CodeSuggestions>,
    provider: Provider,
    address: Option<String>,
) -> AppResult<Models> {
    Ok(
        match suggestions.models(provider, address.as_deref()).await {
            Ok(models) => Models::Models { models },
            Err(failure) => Models::Failed { failure },
        },
    )
}

#[tauri::command]
pub async fn code_suggestion_test(
    suggestions: State<'_, CodeSuggestions>,
    setup: Setup,
) -> AppResult<Answer> {
    let before =
        "// Adds two numbers.\nexport const add = (first: number, second: number) => {\n  return ";
    Ok(suggestions.suggest(&setup, "add.ts", before, "\n}\n").await)
}

#[tauri::command]
pub async fn code_suggestion_ask(
    window: WebviewWindow,
    suggestions: State<'_, CodeSuggestions>,
    id: u64,
    question: Question,
) -> AppResult<Answer> {
    let Question {
        setup,
        path,
        before,
        after,
        off_folders,
    } = question;
    let (stop, stopped) = oneshot::channel();
    let own = (window.label().to_owned(), id);
    lock(&suggestions.0.running).insert(own.clone(), stop);
    let answer = tokio::select! {
        answer = async {
            if is_in_off_project(&path, off_folders).await {
                return Answer::HeldBack { why: HeldBack::Project };
            }
            suggestions.suggest(&setup, &path, &before, &after).await
        } => answer,
        _ = stopped => Answer::Cancelled,
    };
    lock(&suggestions.0.running).remove(&own);
    Ok(answer)
}

#[tauri::command]
pub async fn code_suggestion_cancel(
    window: WebviewWindow,
    suggestions: State<'_, CodeSuggestions>,
    id: u64,
) -> AppResult<()> {
    if let Some(stop) = lock(&suggestions.0.running).remove(&(window.label().to_owned(), id)) {
        let _ = stop.send(());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn suggestions() -> (tempfile::TempDir, CodeSuggestions) {
        let dir = tempfile::tempdir().unwrap();
        let suggestions = CodeSuggestions::default();
        suggestions.init(dir.path().to_path_buf());
        (dir, suggestions)
    }

    fn setup(address: &str) -> Setup {
        Setup {
            provider: Provider::OpenaiCompatible,
            address: Some(address.into()),
            model: "m".into(),
            effort: None,
        }
    }

    // Port 9 refuses at once, so an answer about contact means that the request was made.
    const NOBODY: &str = "http://127.0.0.1:9/v1";

    #[tokio::test]
    async fn a_key_only_goes_to_the_address_it_was_saved_for() {
        let (_dir, suggestions) = suggestions();
        let provider = Provider::OpenaiCompatible;
        let own = Address::of(provider, Some("https://one.example/v1")).unwrap();
        let other = Address::of(provider, Some("https://two.example/v1")).unwrap();
        suggestions.0.save_key(provider, &own, " sk-1 \n").unwrap();
        let key = suggestions.key_for(provider, &own).await.unwrap().unwrap();
        assert_eq!(key.value.as_str(), "sk-1");
        assert!(
            suggestions
                .key_for(provider, &other)
                .await
                .unwrap()
                .is_none()
        );
        assert_eq!(
            suggestions.0.record().unwrap()[&provider],
            "https://one.example"
        );
        suggestions.0.remove_key(provider).unwrap();
        assert!(suggestions.key_for(provider, &own).await.unwrap().is_none());
        assert!(suggestions.0.record().unwrap().is_empty());
    }

    #[tokio::test]
    async fn a_known_provider_without_a_key_is_not_asked() {
        let (_dir, suggestions) = suggestions();
        let openai = Setup {
            provider: Provider::Openai,
            ..setup("")
        };
        assert_eq!(
            suggestions.suggest(&openai, "a.ts", "x", "").await,
            Answer::Failed {
                failure: Failure::NoKey
            }
        );
    }

    #[tokio::test]
    async fn nothing_leaves_from_a_secret_file_or_beside_a_secret() {
        let (_dir, suggestions) = suggestions();
        let ask = async |path: &str, before: &str, after: &str| {
            suggestions
                .suggest(&setup(NOBODY), path, before, after)
                .await
        };
        for path in ["/p/.env", "/p/.env.local", "/p/server.pem"] {
            assert_eq!(
                ask(path, "A=", "").await,
                Answer::HeldBack {
                    why: HeldBack::File
                },
                "{path}"
            );
        }
        for (before, after) in [
            (
                "const key = \"sk-ant-api03-abcdefghijk",
                "lmnopqrstuvwxyz\"",
            ),
            ("password: \"correcthorse\"\n", ""),
            ("DB_PASSWORD=correcthorse\n", ""),
            ("postgres://me:hunter2@db.example/app", ""),
        ] {
            assert_eq!(
                ask("/p/a.ts", before, after).await,
                Answer::HeldBack {
                    why: HeldBack::Secret
                },
                "{before}"
            );
        }
        for before in [
            "let token: CancellationToken = other;\n",
            "const password = readPassword(input);\n",
            "type Props = { secret: boolean; apiKey: ApiKeyField }\n",
            "const url = 'http://localhost:3000/@me'\n",
        ] {
            assert!(
                matches!(
                    ask("/p/a.ts", before, "").await,
                    Answer::Failed {
                        failure: Failure::NoContact { .. }
                    }
                ),
                "{before}"
            );
        }
    }

    #[test]
    fn text_is_cut_from_the_cursor_outwards() {
        assert_eq!(last_chars("äbcd", 2), "cd");
        assert_eq!(last_chars("äb", 5), "äb");
        assert_eq!(first_chars("äbcd", 2), "äb");
        assert_eq!(first_chars("ä", 5), "ä");
    }
}
