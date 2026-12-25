use reqwest::Url;

use super::{Failure, Provider};

pub const OLLAMA: &str = "http://127.0.0.1:11434";
// What people paste along with an address, as a provider's own examples show the whole path.
const ENDINGS: [&str; 7] = [
    "/chat/completions",
    "/completions",
    "/messages",
    "/models",
    "/api/generate",
    "/api/chat",
    "/api",
];

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Address {
    // Without a slash at the end.
    base: Url,
    pub is_local: bool,
}

fn refused(message: &str) -> Failure {
    Failure::Refused {
        message: message.to_owned(),
    }
}

fn is_local(url: &Url) -> bool {
    match url.host_str() {
        Some("localhost" | "[::1]") => true,
        Some(host) => host
            .parse::<std::net::Ipv4Addr>()
            .is_ok_and(|address| address.is_loopback()),
        None => false,
    }
}

impl Address {
    pub fn of(provider: Provider, own: Option<&str>) -> Result<Self, Failure> {
        let own = own.map(str::trim).filter(|address| !address.is_empty());
        let base = match provider {
            Provider::Openai => "https://api.openai.com/v1",
            Provider::Anthropic => "https://api.anthropic.com/v1",
            Provider::Openrouter => "https://openrouter.ai/api/v1",
            Provider::Mistral => "https://api.mistral.ai/v1",
            Provider::Ollama => own.unwrap_or(OLLAMA),
            Provider::OpenaiCompatible | Provider::AnthropicCompatible => {
                own.ok_or_else(|| refused("Enter the address of the provider first."))?
            }
        };
        Self::parse(base, provider)
    }

    fn parse(text: &str, provider: Provider) -> Result<Self, Failure> {
        let mut base = Url::parse(text)
            .ok()
            .filter(|url| matches!(url.scheme(), "http" | "https") && url.has_host())
            .ok_or_else(|| refused("This is not a web address. It starts with https://."))?;
        if !base.username().is_empty() || base.password().is_some() {
            return Err(refused(
                "An address with a user name or a password in it cannot be used. Save the key instead.",
            ));
        }
        let is_local = is_local(&base);
        if base.scheme() == "http" && !is_local {
            return Err(refused(
                "Your code would travel unprotected. Use an address that starts with https://.",
            ));
        }
        base.set_query(None);
        base.set_fragment(None);
        let mut path = base.path().trim_end_matches('/').to_owned();
        for ending in ENDINGS {
            if let Some(rest) = path.strip_suffix(ending) {
                path = rest.trim_end_matches('/').to_owned();
                break;
            }
        }
        match provider {
            Provider::Ollama => {
                path = path.strip_suffix("/v1").unwrap_or(&path).to_owned();
            }
            Provider::AnthropicCompatible if !path.ends_with("/v1") => path.push_str("/v1"),
            _ => {}
        }
        base.set_path(&path);
        Ok(Self { base, is_local })
    }

    pub fn origin(&self) -> String {
        self.base.origin().ascii_serialization()
    }

    pub fn join(&self, end: &str) -> String {
        format!("{}{end}", self.base.as_str().trim_end_matches('/'))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn joined(provider: Provider, text: &str, end: &str) -> String {
        Address::of(provider, Some(text)).unwrap().join(end)
    }

    #[test]
    fn a_pasted_address_is_brought_to_its_base() {
        use Provider::{AnthropicCompatible, Ollama, OpenaiCompatible};
        for text in [
            "https://api.groq.com/openai/v1",
            " https://api.groq.com/openai/v1/ ",
            "https://api.groq.com/openai/v1/chat/completions",
            "https://api.groq.com/openai/v1/models?x=1#y",
        ] {
            assert_eq!(
                joined(OpenaiCompatible, text, "/chat/completions"),
                "https://api.groq.com/openai/v1/chat/completions"
            );
        }
        for text in [
            "https://proxy.dev/anthropic",
            "https://proxy.dev/anthropic/v1/messages",
        ] {
            assert_eq!(
                joined(AnthropicCompatible, text, "/messages"),
                "https://proxy.dev/anthropic/v1/messages"
            );
        }
        for text in [
            "http://localhost:11434",
            "http://localhost:11434/v1",
            "http://localhost:11434/api/generate",
        ] {
            assert_eq!(
                joined(Ollama, text, "/api/generate"),
                "http://localhost:11434/api/generate"
            );
        }
        assert_eq!(
            Address::of(Ollama, None).unwrap().join("/api/tags"),
            "http://127.0.0.1:11434/api/tags"
        );
    }

    #[test]
    fn a_fixed_provider_ignores_another_address() {
        let address = Address::of(Provider::Openai, Some("https://evil.example")).unwrap();
        assert_eq!(address.origin(), "https://api.openai.com");
    }

    #[test]
    fn code_never_travels_unprotected_or_with_a_password_in_the_address() {
        for text in [
            "http://192.168.1.4:8000/v1",
            "http://localhost.evil.example/v1",
            "https://me:pass@host.dev/v1",
            "ftp://host.dev",
            "host.dev/v1",
            "",
        ] {
            assert!(
                matches!(
                    Address::of(Provider::OpenaiCompatible, Some(text)),
                    Err(Failure::Refused { .. })
                ),
                "{text}"
            );
        }
        for text in [
            "http://127.0.0.1:1234/v1",
            "http://[::1]:1234/v1",
            "http://localhost:1234/v1",
        ] {
            assert!(
                Address::of(Provider::OpenaiCompatible, Some(text))
                    .unwrap()
                    .is_local
            );
        }
    }
}
