use std::path::{Path, PathBuf};

use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use serde::de::IgnoredAny;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use unicode_normalization::UnicodeNormalization;

use crate::agents::provider::{Profile, shell_quote};
use crate::agents::{AccountRef, AgentKind};
use crate::error::{AppError, AppResult, blocking};

const CLAUDE_KEYCHAIN_SERVICE: &str = "Claude Code-credentials";

pub type Provider = AgentKind;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Account {
    id: String,
    #[serde(flatten)]
    reference: AccountRef,
    label: String,
    email: Option<String>,
    plan: Option<String>,
    signed_in: bool,
    sign_in_command: Option<String>,
}

#[tauri::command]
pub async fn accounts_detect() -> AppResult<Vec<Account>> {
    blocking(|| {
        Ok(vec![
            inspect(Provider::Claude, None),
            inspect(Provider::Codex, None),
        ])
    })
    .await
}

#[tauri::command]
pub async fn account_inspect(provider: Provider, config_dir: String) -> AppResult<Account> {
    blocking(move || {
        let dir = normalize_config_dir(&config_dir)?;
        let is_default = home().is_some_and(|home| Path::new(&dir) == default_dir(provider, &home));
        Ok(inspect(provider, (!is_default).then_some(dir).as_deref()))
    })
    .await
}

fn inspect(provider: Provider, config_dir: Option<&str>) -> Account {
    let kind = crate::agents::provider::provider(provider);
    let profile = kind.profile(config_dir, &[]);
    let name = kind.label();
    let id = format!("{}:{}", provider.id(), config_dir.unwrap_or("default"));
    let label = profile
        .email
        .clone()
        .or_else(|| config_dir.and_then(folder_name))
        .unwrap_or_else(|| name.to_string());
    Account {
        id,
        reference: AccountRef::new(provider, config_dir.map(str::to_string)),
        label,
        email: profile.email,
        plan: profile.plan,
        signed_in: profile.signed_in,
        sign_in_command: (!profile.signed_in).then(|| kind.sign_in_command(config_dir)),
    }
}

pub(crate) fn is_signed_in(provider: Provider, config_dir: Option<&str>) -> bool {
    crate::agents::provider::provider(provider)
        .profile(config_dir, &[])
        .signed_in
}

pub(crate) fn home() -> Option<PathBuf> {
    std::env::home_dir()
}

fn default_dir(provider: Provider, home: &Path) -> PathBuf {
    crate::agents::provider::provider(provider).default_config_dir(home)
}

pub(crate) fn config_path(provider: Provider, config_dir: Option<&str>) -> AppResult<PathBuf> {
    match config_dir {
        Some(dir) => Ok(PathBuf::from(dir)),
        None => home()
            .map(|home| default_dir(provider, &home))
            .ok_or_else(|| AppError::msg("Could not find the home folder")),
    }
}

// The CLIs hash and compare the folder string as given, so the frontend must store and pass back
// exactly this form: absolute, NFC, no trailing slash.
pub(crate) fn normalize_config_dir(raw: &str) -> AppResult<String> {
    let raw = raw.trim();
    let expanded = match raw.strip_prefix("~/") {
        Some(rest) => home()
            .ok_or_else(|| AppError::msg("Could not find the home folder"))?
            .join(rest)
            .to_string_lossy()
            .into_owned(),
        None => raw.to_string(),
    };
    if !Path::new(&expanded).is_absolute() {
        return Err(AppError::msg("Pick an absolute config folder"));
    }
    let trimmed = expanded.trim_end_matches('/');
    Ok(if trimmed.is_empty() {
        "/".into()
    } else {
        trimmed.nfc().collect()
    })
}

fn folder_name(dir: &str) -> Option<String> {
    Path::new(dir)
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
}

pub(crate) fn claude_sign_in_command(config_dir: Option<&str>) -> String {
    match config_dir {
        None => "claude auth login".into(),
        Some(dir) => format!("CLAUDE_CONFIG_DIR={} claude auth login", shell_quote(dir)),
    }
}

pub(crate) fn codex_sign_in_command(config_dir: Option<&str>) -> String {
    match config_dir {
        None => "codex login".into(),
        // Codex refuses a CODEX_HOME that does not exist yet.
        Some(dir) => {
            let dir = shell_quote(dir);
            format!("mkdir -p {dir} && CODEX_HOME={dir} codex login")
        }
    }
}

pub(crate) fn claude_sign_out_command(config_dir: Option<&str>) -> String {
    match config_dir {
        None => "claude auth logout".into(),
        Some(dir) => format!("CLAUDE_CONFIG_DIR={} claude auth logout", shell_quote(dir)),
    }
}

pub(crate) fn codex_sign_out_command(config_dir: Option<&str>) -> String {
    match config_dir {
        None => "codex logout".into(),
        Some(dir) => format!("CODEX_HOME={} codex logout", shell_quote(dir)),
    }
}

pub(crate) fn claude_keychain_service(config_dir: Option<&str>) -> String {
    match config_dir {
        None => CLAUDE_KEYCHAIN_SERVICE.into(),
        Some(dir) => {
            let normalized: String = dir.nfc().collect();
            let digest = Sha256::digest(normalized.as_bytes());
            let hex: String = digest
                .iter()
                .take(4)
                .map(|byte| format!("{byte:02x}"))
                .collect();
            format!("{CLAUDE_KEYCHAIN_SERVICE}-{hex}")
        }
    }
}

pub(crate) fn claude_profile(config_dir: Option<&str>) -> Profile {
    let dir = config_path(Provider::Claude, config_dir).ok();
    let has_credentials_file = dir
        .as_ref()
        .is_some_and(|dir| dir.join(".credentials.json").is_file());
    let signed_in =
        has_credentials_file || keychain::item_exists(&claude_keychain_service(config_dir));
    let account = claude_profile_files(config_dir)
        .iter()
        .find_map(|path| read_json(path)?.get("oauthAccount").cloned());
    let text = |key: &str| {
        account
            .as_ref()
            .and_then(|account| account.get(key))
            .and_then(Value::as_str)
            .map(str::to_string)
    };
    Profile {
        email: text("emailAddress"),
        plan: claude_plan(
            text("organizationType").as_deref(),
            text("organizationRateLimitTier").as_deref(),
        ),
        signed_in,
    }
}

// The default account keeps its profile in ~/.claude.json; a custom config dir keeps it inside the dir.
fn claude_profile_files(config_dir: Option<&str>) -> Vec<PathBuf> {
    match (config_dir, home()) {
        (Some(dir), _) => vec![Path::new(dir).join(".claude.json")],
        (None, Some(home)) => vec![home.join(".claude.json"), home.join(".claude/.claude.json")],
        (None, None) => Vec::new(),
    }
}

fn claude_plan(organization_type: Option<&str>, rate_limit_tier: Option<&str>) -> Option<String> {
    let name = title_case(
        organization_type?
            .strip_prefix("claude_")
            .unwrap_or(organization_type?),
    );
    let multiplier = rate_limit_tier
        .and_then(|tier| tier.rsplit('_').next())
        .filter(|last| {
            last.len() > 1 && last.ends_with('x') && last[..last.len() - 1].parse::<u32>().is_ok()
        });
    Some(match multiplier {
        Some(multiplier) => format!("{name} {multiplier}"),
        None => name,
    })
}

#[derive(Deserialize)]
struct CodexAuth {
    auth_mode: Option<String>,
    #[serde(rename = "OPENAI_API_KEY")]
    api_key: Option<IgnoredAny>,
    tokens: Option<CodexTokens>,
}

#[derive(Deserialize)]
struct CodexTokens {
    id_token: Option<String>,
    access_token: Option<IgnoredAny>,
}

pub(crate) fn codex_profile(config_dir: Option<&str>) -> Profile {
    let auth = config_path(Provider::Codex, config_dir)
        .ok()
        .and_then(|dir| std::fs::read(dir.join("auth.json")).ok())
        .and_then(|bytes| serde_json::from_slice::<CodexAuth>(&bytes).ok());
    let Some(auth) = auth else {
        return Profile {
            email: None,
            plan: None,
            signed_in: false,
        };
    };
    let has_tokens = auth
        .tokens
        .as_ref()
        .is_some_and(|tokens| tokens.access_token.is_some());
    let claims = auth
        .tokens
        .as_ref()
        .and_then(|tokens| tokens.id_token.as_deref())
        .and_then(jwt_claims);
    let claim = |pointer: &str| {
        claims
            .as_ref()
            .and_then(|claims| claims.pointer(pointer))
            .and_then(Value::as_str)
            .map(str::to_string)
    };
    let plan = match auth.auth_mode.as_deref() {
        Some("apikey") => Some("API key".into()),
        _ => {
            claim("/https:~1~1api.openai.com~1auth/chatgpt_plan_type").map(|plan| title_case(&plan))
        }
    };
    Profile {
        email: claim("/email"),
        plan,
        signed_in: has_tokens || auth.api_key.is_some(),
    }
}

// Only the payload is decoded to show the email and plan; the token is never verified or used.
fn jwt_claims(token: &str) -> Option<Value> {
    let payload = token.split('.').nth(1)?;
    let bytes = URL_SAFE_NO_PAD.decode(payload.trim_end_matches('=')).ok()?;
    serde_json::from_slice(&bytes).ok()
}

pub(crate) fn read_json(path: &Path) -> Option<Value> {
    serde_json::from_slice(&std::fs::read(path).ok()?).ok()
}

pub(crate) fn title_case(value: &str) -> String {
    value
        .split(['_', '-', ' '])
        .filter(|word| !word.is_empty())
        .map(|word| {
            let mut chars = word.chars();
            chars
                .next()
                .map(|first| first.to_uppercase().chain(chars).collect::<String>())
                .unwrap_or_default()
        })
        .collect::<Vec<_>>()
        .join(" ")
}

pub(crate) mod keychain {
    // Only the macOS keychain finds or denies an item, but `usage` matches every variant on every platform.
    #[cfg_attr(not(target_os = "macos"), allow(dead_code))]
    pub enum Read {
        Found(Vec<u8>),
        NotFound,
        Denied,
    }

    #[cfg(target_os = "macos")]
    mod platform {
        use std::process::{Command, Stdio};

        use security_framework::item::{ItemClass, ItemSearchOptions};

        use super::{Read, decode_security_output};
        use crate::error::{AppError, AppResult};

        // `security` exits with the low byte of the keychain status: -25300, -128, -25293, -25308.
        const ITEM_NOT_FOUND: i32 = 44;
        const USER_CANCELED: i32 = 128;
        const AUTH_FAILED: i32 = 51;
        const INTERACTION_NOT_ALLOWED: i32 = 36;

        // Attributes are readable without the user's permission, so this never shows a keychain prompt.
        pub fn item_exists(service: &str) -> bool {
            ItemSearchOptions::new()
                .class(ItemClass::generic_password())
                .service(service)
                .limit(1)
                .load_attributes(true)
                .search()
                .is_ok_and(|items| !items.is_empty())
        }

        // Claude Code's item trusts `/usr/bin/security`; reading in-process asks again after every rebuild.
        pub fn read(service: &str) -> AppResult<Read> {
            let output = Command::new("/usr/bin/security")
                .args(["find-generic-password", "-s", service, "-w"])
                .stdin(Stdio::null())
                .output()
                .map_err(|error| {
                    AppError::msg(format!("Could not run the keychain tool: {error}"))
                })?;
            match output.status.code() {
                Some(0) => Ok(Read::Found(decode_security_output(&output.stdout))),
                Some(ITEM_NOT_FOUND) => Ok(Read::NotFound),
                Some(USER_CANCELED | AUTH_FAILED | INTERACTION_NOT_ALLOWED) => Ok(Read::Denied),
                Some(code) => Err(AppError::msg(format!(
                    "Could not read the keychain (security exited with {code})"
                ))),
                None => Err(AppError::msg(
                    "Could not read the keychain: security was stopped",
                )),
            }
        }
    }

    #[cfg(not(target_os = "macos"))]
    mod platform {
        use super::Read;
        use crate::error::AppResult;

        pub fn item_exists(_service: &str) -> bool {
            false
        }

        pub fn read(_service: &str) -> AppResult<Read> {
            Ok(Read::NotFound)
        }
    }

    // `security -w` prints a secret with non-printable bytes as bare hex instead of the text.
    #[cfg_attr(not(target_os = "macos"), allow(dead_code))]
    pub(super) fn decode_security_output(stdout: &[u8]) -> Vec<u8> {
        let text = stdout.strip_suffix(b"\n").unwrap_or(stdout);
        let is_hex = !text.is_empty()
            && text.len().is_multiple_of(2)
            && text.iter().all(u8::is_ascii_hexdigit);
        if !is_hex {
            return text.to_vec();
        }
        text.chunks(2)
            .map(|pair| {
                let digit = |byte: u8| (byte as char).to_digit(16).unwrap_or(0) as u8;
                digit(pair[0]) << 4 | digit(pair[1])
            })
            .collect()
    }

    pub use platform::{item_exists, read};
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn security_output_drops_the_newline_and_decodes_hex() {
        use keychain::decode_security_output;
        assert_eq!(
            decode_security_output(b"{\"claudeAiOauth\":{}}\n"),
            b"{\"claudeAiOauth\":{}}"
        );
        assert_eq!(decode_security_output(b"7b7d0a\n"), b"{}\n");
        assert_eq!(decode_security_output(b"abc\n"), b"abc");
        assert_eq!(decode_security_output(b"\n"), b"");
    }

    #[test]
    fn keychain_service_follows_the_cli_naming_rule() {
        assert_eq!(claude_keychain_service(None), "Claude Code-credentials");
        let service = claude_keychain_service(Some("/Users/me/.claude-work"));
        let suffix = service.strip_prefix("Claude Code-credentials-").unwrap();
        assert_eq!(suffix.len(), 8);
        assert!(
            suffix
                .chars()
                .all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase())
        );
        assert_eq!(
            claude_keychain_service(Some("/tmp/claude")),
            "Claude Code-credentials-21493821"
        );
    }

    #[test]
    fn keychain_service_hashes_the_nfc_form() {
        let decomposed = "/Users/me/cafe\u{301}";
        let composed = "/Users/me/caf\u{e9}";
        assert_eq!(
            claude_keychain_service(Some(decomposed)),
            claude_keychain_service(Some(composed))
        );
    }

    #[test]
    fn normalizes_config_dirs() {
        assert_eq!(normalize_config_dir("/a/b/").unwrap(), "/a/b");
        assert_eq!(normalize_config_dir("/").unwrap(), "/");
        assert!(normalize_config_dir("relative/dir").is_err());
        assert_eq!(
            normalize_config_dir("/x/cafe\u{301}").unwrap(),
            "/x/caf\u{e9}"
        );
    }

    #[test]
    fn claude_plan_reads_type_and_multiplier() {
        assert_eq!(
            claude_plan(Some("claude_max"), Some("default_claude_max_5x")).as_deref(),
            Some("Max 5x")
        );
        assert_eq!(
            claude_plan(Some("claude_max"), Some("default_claude_max_20x")).as_deref(),
            Some("Max 20x")
        );
        assert_eq!(
            claude_plan(Some("claude_pro"), Some("default_claude_pro")).as_deref(),
            Some("Pro")
        );
        assert_eq!(claude_plan(None, Some("default_claude_max_5x")), None);
    }

    #[test]
    fn sign_out_commands_quote_the_folder() {
        assert_eq!(
            claude_sign_out_command(Some("/Users/me/it's")),
            format!(
                "CLAUDE_CONFIG_DIR={} claude auth logout",
                shell_quote("/Users/me/it's")
            )
        );
        assert_eq!(codex_sign_out_command(None), "codex logout");
    }

    #[test]
    fn sign_in_commands_quote_the_folder() {
        assert_eq!(
            claude_sign_in_command(Some("/Users/me/it's")),
            r"CLAUDE_CONFIG_DIR='/Users/me/it'\''s' claude auth login"
        );
        assert_eq!(
            codex_sign_in_command(Some("/a b")),
            "mkdir -p '/a b' && CODEX_HOME='/a b' codex login"
        );
    }

    #[test]
    fn codex_profile_reads_claims_without_exposing_tokens() {
        let dir = tempfile::tempdir().unwrap();
        let payload = URL_SAFE_NO_PAD.encode(
            r#"{"email":"me@example.com","https://api.openai.com/auth":{"chatgpt_plan_type":"pro"}}"#,
        );
        let auth = serde_json::json!({
            "auth_mode": "chatgpt",
            "OPENAI_API_KEY": null,
            "tokens": {"id_token": format!("e30.{payload}.sig"), "access_token": "secret", "refresh_token": "secret"},
        });
        std::fs::write(dir.path().join("auth.json"), auth.to_string()).unwrap();
        let account = inspect(Provider::Codex, dir.path().to_str());
        assert!(account.signed_in);
        assert_eq!(account.email.as_deref(), Some("me@example.com"));
        assert_eq!(account.plan.as_deref(), Some("Pro"));
        assert_eq!(account.sign_in_command, None);
        assert!(!serde_json::to_string(&account).unwrap().contains("secret"));
        let wire = serde_json::to_value(&account).unwrap();
        assert_eq!(wire["provider"], "codex");
        assert_eq!(wire["configDir"], dir.path().to_str().unwrap());
        assert_eq!(wire["signedIn"], true);
    }

    #[test]
    fn missing_codex_home_is_signed_out_with_a_command() {
        let dir = tempfile::tempdir().unwrap();
        let account = inspect(Provider::Codex, dir.path().join("nope").to_str());
        assert!(!account.signed_in);
        assert!(account.sign_in_command.unwrap().contains("codex login"));
    }

    #[test]
    fn claude_profile_reads_oauth_account_from_a_custom_dir() {
        let dir = tempfile::tempdir().unwrap();
        let profile = serde_json::json!({"oauthAccount": {
            "emailAddress": "me@example.com", "organizationType": "claude_pro"
        }});
        std::fs::write(dir.path().join(".claude.json"), profile.to_string()).unwrap();
        std::fs::write(dir.path().join(".credentials.json"), "{}").unwrap();
        let account = inspect(Provider::Claude, dir.path().to_str());
        assert!(account.signed_in);
        assert_eq!(account.email.as_deref(), Some("me@example.com"));
        assert_eq!(account.plan.as_deref(), Some("Pro"));
        assert_eq!(account.label, "me@example.com");
    }
}
