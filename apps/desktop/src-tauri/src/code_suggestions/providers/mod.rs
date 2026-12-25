use std::sync::OnceLock;

use reqwest::header::{AUTHORIZATION, CONTENT_TYPE, HeaderName, HeaderValue};
use serde_json::{Value, json};

use super::address::Address;
use super::{CONNECT_TIMEOUT, Failure, Provider, Setup, TIMEOUT, clean};
use crate::appearance::themes::cause;

const BODY_MAX_BYTES: usize = 16 * 1024 * 1024;
const MESSAGE_MAX_CHARS: usize = 300;
const MODELS_MAX: usize = 2_000;
// Thinking counts as output too, so a small limit would leave a model that thinks without an answer.
const CHAT_TOKENS: u32 = 4_096;
const CHAT_TOKENS_WITH_EFFORT: u32 = 8_192;
// These models only fill the gap, and do not know when to stop.
const FILL_TOKENS: u32 = 256;
const ANTHROPIC_VERSION: &str = "2023-06-01";

const RULES: &str = "You are the autocomplete of a code editor. You get one file with the cursor marked as <|cursor|>. \
Answer with only the text to insert at the cursor. No explanation, no Markdown fence, and nothing that already stands \
before or after the cursor. Keep the indentation, the naming and the style of the file. Write what the person most \
likely types next: usually the rest of the line or a few lines, never more than 15. In prose, finish the sentence in \
its language. If nothing fits, answer with nothing.";

pub struct Prompt<'a> {
    pub name: &'a str,
    pub before: &'a str,
    pub after: &'a str,
}

impl Prompt<'_> {
    fn as_message(&self) -> String {
        let Self {
            name,
            before,
            after,
        } = self;
        format!("File: {name}\n\n{before}<|cursor|>{after}")
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Way {
    Chat,
    Messages,
    MistralFill,
    OllamaFill,
    OllamaChat,
}

fn way_of(setup: &Setup) -> Way {
    match setup.provider {
        Provider::Openai | Provider::Openrouter | Provider::OpenaiCompatible => Way::Chat,
        Provider::Anthropic | Provider::AnthropicCompatible => Way::Messages,
        // Only its code models fill a gap; the others are asked like any chat model.
        Provider::Mistral if setup.model.contains("codestral") => Way::MistralFill,
        Provider::Mistral => Way::Chat,
        Provider::Ollama => Way::OllamaFill,
    }
}

impl Way {
    fn path(self) -> &'static str {
        match self {
            Self::Chat => "/chat/completions",
            Self::Messages => "/messages",
            Self::MistralFill => "/fim/completions",
            Self::OllamaFill => "/api/generate",
            Self::OllamaChat => "/api/chat",
        }
    }
}

fn effort_of(setup: &Setup) -> Option<&str> {
    setup
        .effort
        .as_deref()
        .map(str::trim)
        .filter(|effort| !effort.is_empty())
}

// Ollama takes a switch or, for some models, a level.
fn thinking(effort: &str) -> Value {
    match effort {
        "true" | "on" => Value::Bool(true),
        "false" | "off" | "none" => Value::Bool(false),
        level => level.into(),
    }
}

fn body(way: Way, setup: &Setup, prompt: &Prompt<'_>) -> Value {
    let model = setup.model.trim();
    let effort = effort_of(setup);
    let tokens = if effort.is_some() {
        CHAT_TOKENS_WITH_EFFORT
    } else {
        CHAT_TOKENS
    };
    let messages = json!([
        { "role": "system", "content": RULES },
        { "role": "user", "content": prompt.as_message() },
    ]);
    match way {
        Way::Chat => {
            let limit = match setup.provider {
                Provider::Openai | Provider::Openrouter => "max_completion_tokens",
                _ => "max_tokens",
            };
            let mut body = json!({ "model": model, "messages": messages, limit: tokens });
            match (setup.provider, effort) {
                (_, None) => {}
                (Provider::Openrouter, Some(effort)) => {
                    body["reasoning"] = json!({ "effort": effort, "exclude": true });
                }
                (_, Some(effort)) => body["reasoning_effort"] = effort.into(),
            }
            body
        }
        Way::Messages => {
            let mut body = json!({
                "model": model,
                "system": RULES,
                "messages": [{ "role": "user", "content": prompt.as_message() }],
                "max_tokens": tokens,
            });
            if let Some(effort) = effort {
                body["output_config"] = json!({ "effort": effort });
            }
            body
        }
        Way::MistralFill => json!({
            "model": model,
            "prompt": prompt.before,
            "suffix": prompt.after,
            "max_tokens": FILL_TOKENS,
        }),
        Way::OllamaFill => {
            let mut body = json!({
                "model": model,
                "prompt": prompt.before,
                "suffix": prompt.after,
                "stream": false,
                "options": { "num_predict": FILL_TOKENS },
            });
            if let Some(effort) = effort {
                body["think"] = thinking(effort);
            }
            body
        }
        Way::OllamaChat => {
            let mut body = json!({
                "model": model,
                "messages": messages,
                "stream": false,
                "options": { "num_predict": tokens },
            });
            if let Some(effort) = effort {
                body["think"] = thinking(effort);
            }
            body
        }
    }
}

fn text_at<'a>(answer: &'a Value, path: &str) -> &'a str {
    answer.pointer(path).and_then(Value::as_str).unwrap_or("")
}

// A list of parts holds thoughts and tool calls too, so only the text ones count.
fn text_of(content: Option<&Value>) -> String {
    match content {
        Some(Value::String(text)) => text.clone(),
        Some(Value::Array(parts)) => parts
            .iter()
            .filter(|part| part["type"] == "text")
            .filter_map(|part| part["text"].as_str())
            .collect(),
        _ => String::new(),
    }
}

fn read_answer(way: Way, answer: &Value) -> Result<String, Failure> {
    let (text, end) = match way {
        Way::Chat | Way::MistralFill => (
            text_of(answer.pointer("/choices/0/message/content")),
            text_at(answer, "/choices/0/finish_reason"),
        ),
        Way::Messages => (
            text_of(answer.get("content")),
            text_at(answer, "/stop_reason"),
        ),
        Way::OllamaFill => (
            text_of(answer.get("response")),
            text_at(answer, "/done_reason"),
        ),
        Way::OllamaChat => (
            text_of(answer.pointer("/message/content")),
            text_at(answer, "/done_reason"),
        ),
    };
    if text.trim().is_empty() && matches!(end, "length" | "max_tokens") {
        return Err(Failure::Refused {
            message: "The model spent its whole answer on thinking. Choose a lower effort.".into(),
        });
    }
    Ok(text)
}

fn failure(status: u16, answer: Option<&Value>, key: Option<&str>) -> Failure {
    let said = answer
        .and_then(|answer| {
            ["/error/message", "/message", "/error", "/detail"]
                .iter()
                .find_map(|path| answer.pointer(path)?.as_str())
        })
        .map(|text| without_key(text.trim(), key))
        .filter(|text| !text.is_empty());
    match status {
        401 | 403 => Failure::KeyRefused { message: said },
        402 | 429 => Failure::TooMany { message: said },
        404 => Failure::NotFound { message: said },
        408 | 504 => Failure::TimedOut,
        _ => Failure::Refused {
            message: said.unwrap_or_else(|| format!("The provider answered with {status}.")),
        },
    }
}

fn without_key(text: &str, key: Option<&str>) -> String {
    match key {
        Some(key) => text.replace(key, "[key]"),
        None => text.to_owned(),
    }
    .chars()
    .take(MESSAGE_MAX_CHARS)
    .collect()
}

// OpenRouter can send an error with status 200, and names the real one inside.
fn read(status: u16, bytes: &[u8], key: Option<&str>) -> Result<Value, Failure> {
    let answer = serde_json::from_slice::<Value>(bytes).ok();
    let error = answer
        .as_ref()
        .and_then(|answer| answer.get("error"))
        .filter(|error| !error.is_null());
    let is_fine = (200..300).contains(&status);
    if !is_fine || error.is_some() {
        let inside = error
            .and_then(|error| error["code"].as_u64())
            .and_then(|code| u16::try_from(code).ok());
        let status = if is_fine {
            inside.unwrap_or(500)
        } else {
            status
        };
        return Err(failure(status, answer.as_ref(), key));
    }
    answer.ok_or_else(|| Failure::Refused {
        message: "The provider sent an answer Mood Code cannot read. Check the address.".into(),
    })
}

fn client(is_local: bool) -> Result<&'static reqwest::Client, Failure> {
    static LOCAL: OnceLock<reqwest::Client> = OnceLock::new();
    static REMOTE: OnceLock<reqwest::Client> = OnceLock::new();
    let slot = if is_local { &LOCAL } else { &REMOTE };
    if let Some(client) = slot.get() {
        return Ok(client);
    }
    // A redirect would carry the key and the code to another address, so none is followed.
    let mut builder = reqwest::Client::builder()
        .connect_timeout(CONNECT_TIMEOUT)
        .timeout(TIMEOUT)
        .redirect(reqwest::redirect::Policy::none())
        .user_agent("Mood Code");
    if is_local {
        builder = builder.no_proxy();
    }
    let client = builder.build().map_err(|error| Failure::NoContact {
        message: cause(&error),
    })?;
    Ok(slot.get_or_init(|| client))
}

fn with_key(
    request: reqwest::RequestBuilder,
    provider: Provider,
    key: Option<&str>,
) -> Result<reqwest::RequestBuilder, Failure> {
    let request = match provider {
        Provider::Anthropic | Provider::AnthropicCompatible => {
            request.header("anthropic-version", ANTHROPIC_VERSION)
        }
        _ => request,
    };
    let Some(key) = key else {
        return Ok(request);
    };
    let (name, value) = match provider {
        // Anthropic itself calls this header the old way, but it is the one that other servers copied.
        Provider::AnthropicCompatible => (HeaderName::from_static("x-api-key"), key.to_owned()),
        _ => (AUTHORIZATION, format!("Bearer {key}")),
    };
    let mut value =
        HeaderValue::from_str(&value).map_err(|_| Failure::KeyRefused { message: None })?;
    value.set_sensitive(true);
    Ok(request.header(name, value))
}

async fn send(
    request: reqwest::RequestBuilder,
    provider: Provider,
    key: Option<&str>,
) -> Result<Value, Failure> {
    let lost = |error: reqwest::Error| {
        if error.is_timeout() {
            Failure::TimedOut
        } else {
            Failure::NoContact {
                message: without_key(&cause(&error), key),
            }
        }
    };
    let mut response = with_key(request, provider, key)?
        .send()
        .await
        .map_err(lost)?;
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(lost)? {
        if bytes.len() + chunk.len() > BODY_MAX_BYTES {
            return Err(Failure::Refused {
                message: "The provider sent more than Mood Code reads at once.".into(),
            });
        }
        bytes.extend_from_slice(&chunk);
    }
    read(response.status().as_u16(), &bytes, key)
}

async fn ask_in(
    way: Way,
    setup: &Setup,
    address: &Address,
    key: Option<&str>,
    prompt: &Prompt<'_>,
) -> Result<String, Failure> {
    let request = client(address.is_local)?
        .post(address.join(way.path()))
        .header(CONTENT_TYPE, "application/json")
        .body(body(way, setup, prompt).to_string());
    let answer = read_answer(way, &send(request, setup.provider, key).await?)?;
    Ok(match way {
        Way::MistralFill | Way::OllamaFill => answer,
        Way::Chat | Way::Messages | Way::OllamaChat => clean::unwrapped(&answer, prompt.name),
    })
}

// Ollama's words for a model that was not made to fill a gap.
fn cannot_fill(failure: &Failure) -> bool {
    matches!(failure, Failure::Refused { message } if message.contains("does not support insert"))
}

pub async fn ask(
    setup: &Setup,
    address: &Address,
    key: Option<&str>,
    prompt: &Prompt<'_>,
) -> Result<String, Failure> {
    if setup.model.trim().is_empty() {
        return Err(Failure::NotFound {
            message: Some("Choose a model first.".into()),
        });
    }
    let way = way_of(setup);
    match ask_in(way, setup, address, key, prompt).await {
        Err(failure) if way == Way::OllamaFill && cannot_fill(&failure) => {
            ask_in(Way::OllamaChat, setup, address, key, prompt).await
        }
        answer => answer,
    }
}

fn model_names(provider: Provider, answer: &Value) -> Vec<String> {
    let (list, name) = match provider {
        Provider::Ollama => ("models", "name"),
        _ => ("data", "id"),
    };
    let mut models: Vec<&Value> = answer[list].as_array().into_iter().flatten().collect();
    if provider == Provider::Mistral {
        let can = |model: &Value, what: &str| model["capabilities"][what] == true;
        models.retain(|model| can(model, "completion_fim") || can(model, "completion_chat"));
        models.sort_by_key(|model| !can(model, "completion_fim"));
    }
    let mut names: Vec<String> = Vec::new();
    for model in models {
        let Some(name) = model[name].as_str() else {
            continue;
        };
        if names.len() < MODELS_MAX && !names.iter().any(|known| known == name) {
            names.push(name.to_owned());
        }
    }
    names
}

pub async fn models(
    provider: Provider,
    address: &Address,
    key: Option<&str>,
) -> Result<Vec<String>, Failure> {
    let path = match provider {
        Provider::Ollama => "/api/tags",
        Provider::Anthropic => "/models?limit=1000",
        _ => "/models",
    };
    let request = client(address.is_local)?.get(address.join(path));
    let answer = send(request, provider, key).await?;
    Ok(model_names(provider, &answer))
}

#[cfg(test)]
mod tests;
