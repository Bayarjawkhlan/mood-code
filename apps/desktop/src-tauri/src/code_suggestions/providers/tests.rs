use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;

use super::*;

const PROMPT: Prompt<'static> = Prompt {
    name: "add.ts",
    before: "return ",
    after: "\n}",
};

fn setup(provider: Provider, model: &str, effort: Option<&str>) -> Setup {
    Setup {
        provider,
        address: None,
        model: model.into(),
        effort: effort.map(str::to_owned),
    }
}

fn body_of(setup: &Setup) -> Value {
    body(way_of(setup), setup, &PROMPT)
}

#[test]
fn the_effort_goes_out_as_written_and_not_at_all_when_empty() {
    let sent = |provider, effort| body_of(&setup(provider, "m", effort));
    let odd = Some("ultra-9");
    assert_eq!(sent(Provider::Openai, odd)["reasoning_effort"], "ultra-9");
    assert_eq!(
        sent(Provider::OpenaiCompatible, odd)["reasoning_effort"],
        "ultra-9"
    );
    assert_eq!(
        sent(Provider::Openrouter, odd)["reasoning"]["effort"],
        "ultra-9"
    );
    assert_eq!(
        sent(Provider::Anthropic, odd)["output_config"]["effort"],
        "ultra-9"
    );
    assert_eq!(sent(Provider::Ollama, odd)["think"], "ultra-9");
    assert_eq!(sent(Provider::Ollama, Some("none"))["think"], false);
    for provider in [
        Provider::Openai,
        Provider::Openrouter,
        Provider::OpenaiCompatible,
        Provider::Anthropic,
        Provider::Mistral,
        Provider::Ollama,
    ] {
        for empty in [None, Some(""), Some("  ")] {
            let body = sent(provider, empty);
            for field in ["reasoning_effort", "reasoning", "output_config", "think"] {
                assert!(body.get(field).is_none(), "{provider:?} {field}");
            }
        }
    }
}

#[test]
fn no_request_has_a_field_that_newer_models_refuse() {
    for provider in [
        Provider::Openai,
        Provider::Anthropic,
        Provider::Openrouter,
        Provider::Mistral,
    ] {
        let body = body_of(&setup(provider, "m", None));
        for field in ["temperature", "top_p", "stop"] {
            assert!(body.get(field).is_none(), "{provider:?} {field}");
        }
    }
    let openai = body_of(&setup(Provider::Openai, "m", None));
    assert!(openai.get("max_tokens").is_none() && openai["max_completion_tokens"].is_u64());
    let other = body_of(&setup(Provider::OpenaiCompatible, "m", None));
    assert!(other.get("max_completion_tokens").is_none() && other["max_tokens"].is_u64());
}

#[test]
fn a_model_that_fills_gaps_gets_the_text_around_the_cursor_apart() {
    for (provider, model) in [
        (Provider::Mistral, "codestral-latest"),
        (Provider::Ollama, "qwen2.5-coder"),
    ] {
        let body = body_of(&setup(provider, model, None));
        assert_eq!(body["prompt"], "return ");
        assert_eq!(body["suffix"], "\n}");
    }
    let chat = body_of(&setup(Provider::Mistral, "mistral-small-latest", None));
    assert!(
        chat["messages"][1]["content"]
            .as_str()
            .unwrap()
            .ends_with("return <|cursor|>\n}")
    );
}

#[test]
fn the_answer_is_found_behind_thoughts() {
    let read = |way, answer| read_answer(way, &answer).unwrap();
    assert_eq!(
        read(
            Way::Messages,
            json!({ "content": [{ "type": "thinking", "thinking": "" }, { "type": "text", "text": "a + b" }], "stop_reason": "end_turn" })
        ),
        "a + b"
    );
    assert_eq!(
        read(
            Way::Chat,
            json!({ "choices": [{ "message": { "content": "a + b", "reasoning": "x" }, "finish_reason": "stop" }] })
        ),
        "a + b"
    );
    assert_eq!(
        read(
            Way::OllamaFill,
            json!({ "response": "a + b", "thinking": "x", "done_reason": "stop" })
        ),
        "a + b"
    );
    assert_eq!(read(Way::Chat, json!({ "choices": [] })), "");
    let spent = json!({ "choices": [{ "message": { "content": "" }, "finish_reason": "length" }] });
    assert!(
        matches!(read_answer(Way::Chat, &spent), Err(Failure::Refused { message }) if message.contains("lower effort"))
    );
}

#[test]
fn a_refusal_keeps_the_reason_and_never_the_key() {
    let key = Some("sk-secret");
    let failed = |status, body: &str| read(status, body.as_bytes(), key).unwrap_err();
    assert_eq!(
        failed(
            401,
            r#"{"error":{"message":"Incorrect API key provided: sk-secret."}}"#
        ),
        Failure::KeyRefused {
            message: Some("Incorrect API key provided: [key].".into())
        }
    );
    assert_eq!(
        failed(404, r#"{"error":"model 'x' not found"}"#),
        Failure::NotFound {
            message: Some("model 'x' not found".into())
        }
    );
    assert_eq!(
        failed(
            200,
            r#"{"error":{"code":402,"message":"Insufficient credits"}}"#
        ),
        Failure::TooMany {
            message: Some("Insufficient credits".into())
        }
    );
    assert_eq!(
        failed(502, "<html>"),
        Failure::Refused {
            message: "The provider answered with 502.".into()
        }
    );
    assert!(matches!(failed(200, "<html>"), Failure::Refused { .. }));
    assert_eq!(
        read(200, br#"{"error":null,"data":[]}"#, None).unwrap()["data"],
        json!([])
    );
}

#[test]
fn models_are_listed_once_and_those_that_fill_gaps_come_first() {
    let mistral = json!({ "data": [
        { "id": "chat", "capabilities": { "completion_chat": true, "completion_fim": false } },
        { "id": "embed", "capabilities": { "completion_chat": false } },
        { "id": "code", "capabilities": { "completion_chat": true, "completion_fim": true } },
        { "id": "code", "capabilities": { "completion_fim": true } },
    ] });
    assert_eq!(model_names(Provider::Mistral, &mistral), ["code", "chat"]);
    let ollama = json!({ "models": [{ "name": "qwen2.5-coder:7b" }] });
    assert_eq!(model_names(Provider::Ollama, &ollama), ["qwen2.5-coder:7b"]);
    assert!(model_names(Provider::Openai, &json!({ "data": null })).is_empty());
}

// Answers each request with the next of `answers`, and hands back what was asked.
async fn server(
    answers: Vec<(u16, &'static str)>,
) -> (Address, tokio::task::JoinHandle<Vec<String>>) {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = format!("http://{}", listener.local_addr().unwrap());
    let served = tokio::spawn(async move {
        let mut asked = Vec::new();
        for (status, body) in answers {
            let (mut stream, _) = listener.accept().await.unwrap();
            let mut request = Vec::new();
            loop {
                let mut part = [0; 4096];
                let read = stream.read(&mut part).await.unwrap();
                request.extend_from_slice(&part[..read]);
                let text = String::from_utf8_lossy(&request);
                let length = text
                    .to_lowercase()
                    .split_once("content-length: ")
                    .and_then(|(_, rest)| rest.split("\r\n").next()?.parse::<usize>().ok())
                    .unwrap_or(0);
                if read == 0
                    || text
                        .split_once("\r\n\r\n")
                        .is_some_and(|(_, body)| body.len() >= length)
                {
                    break;
                }
            }
            asked.push(String::from_utf8_lossy(&request).into_owned());
            let answer = format!(
                "HTTP/1.1 {status} X\r\nlocation: https://elsewhere.example/\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}",
                body.len()
            );
            stream.write_all(answer.as_bytes()).await.unwrap();
        }
        asked
    });
    let address = Address::of(Provider::OpenaiCompatible, Some(&address)).unwrap();
    (address, served)
}

#[tokio::test]
async fn a_request_carries_the_key_the_way_each_kind_expects() {
    let chat = r#"{"choices":[{"message":{"content":"a + b"}}]}"#;
    let (address, served) = server(vec![
        (200, chat),
        (200, r#"{"content":[{"type":"text","text":"c"}]}"#),
        (200, chat),
    ])
    .await;
    let key = Some("sk-1");
    let openai = setup(Provider::OpenaiCompatible, "m", None);
    assert_eq!(ask(&openai, &address, key, &PROMPT).await.unwrap(), "a + b");
    let anthropic = setup(Provider::AnthropicCompatible, "m", None);
    assert_eq!(ask(&anthropic, &address, key, &PROMPT).await.unwrap(), "c");
    ask(&openai, &address, None, &PROMPT).await.unwrap();
    let asked = served.await.unwrap();
    assert!(asked[0].starts_with("POST /chat/completions "));
    assert!(asked[0].contains("authorization: Bearer sk-1\r\n"));
    assert!(asked[1].starts_with("POST /messages "));
    assert!(asked[1].contains("x-api-key: sk-1\r\n") && asked[1].contains("anthropic-version: "));
    assert!(!asked[2].contains("authorization"));
}

#[tokio::test]
async fn a_local_model_that_cannot_fill_gaps_is_asked_as_a_chat() {
    let (address, served) = server(vec![
        (400, r#"{"error":"\"x\" does not support insert"}"#),
        (200, r#"{"message":{"content":"a + b"}}"#),
    ])
    .await;
    let ollama = setup(Provider::Ollama, "x", None);
    assert_eq!(
        ask(&ollama, &address, None, &PROMPT).await.unwrap(),
        "a + b"
    );
    let asked = served.await.unwrap();
    assert!(asked[0].starts_with("POST /api/generate ") && asked[1].starts_with("POST /api/chat "));
}

#[tokio::test]
async fn a_redirect_is_not_followed_and_a_dead_server_is_named() {
    let (address, served) = server(vec![(307, "")]).await;
    let setup = setup(Provider::OpenaiCompatible, "m", None);
    let moved = ask(&setup, &address, Some("sk-1"), &PROMPT).await;
    assert!(matches!(moved, Err(Failure::Refused { .. })), "{moved:?}");
    served.await.unwrap();
    let gone = ask(&setup, &address, None, &PROMPT).await;
    assert!(matches!(gone, Err(Failure::NoContact { .. })), "{gone:?}");
}
