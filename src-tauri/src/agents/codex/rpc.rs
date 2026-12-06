use serde_json::{Value, json};

pub fn request(id: u64, method: &str, params: Value) -> String {
    json!({ "jsonrpc": "2.0", "id": id, "method": method, "params": params }).to_string()
}

pub fn notification(method: &str) -> String {
    json!({ "jsonrpc": "2.0", "method": method }).to_string()
}

pub fn response(id: &Value, result: Value) -> String {
    json!({ "jsonrpc": "2.0", "id": id, "result": result }).to_string()
}

pub fn error_response(id: &Value, message: &str) -> String {
    json!({ "jsonrpc": "2.0", "id": id, "error": { "code": -32601, "message": message } })
        .to_string()
}

#[derive(Debug, PartialEq)]
pub enum Incoming {
    Response {
        id: u64,
        result: Result<Value, String>,
    },
    Request {
        id: Value,
        method: String,
        params: Value,
    },
    Notification {
        method: String,
        params: Value,
    },
}

pub fn parse(line: &str) -> Option<Incoming> {
    let value: Value = serde_json::from_str(line).ok()?;
    let method = value["method"].as_str().map(str::to_string);
    match (value.get("id"), method) {
        (Some(id), Some(method)) => Some(Incoming::Request {
            id: id.clone(),
            method,
            params: value.get("params").cloned().unwrap_or(Value::Null),
        }),
        (None, Some(method)) => Some(Incoming::Notification {
            method,
            params: value.get("params").cloned().unwrap_or(Value::Null),
        }),
        (Some(id), None) => {
            let id = id.as_u64()?;
            let result = match value.get("error") {
                Some(error) => Err(error["message"]
                    .as_str()
                    .unwrap_or("Codex returned an error")
                    .to_string()),
                None => Ok(value.get("result").cloned().unwrap_or(Value::Null)),
            };
            Some(Incoming::Response { id, result })
        }
        (None, None) => None,
    }
}

pub fn approval_reply(id: &Value, decision: &str) -> String {
    response(id, json!({ "decision": decision }))
}

// Requests the app does not show (legacy approvals, elicitations, tool calls) get a refusal that keeps the turn moving.
pub fn refusal(id: &Value, method: &str) -> String {
    let result = match method {
        "item/commandExecution/requestApproval" | "item/fileChange/requestApproval" => {
            json!({ "decision": "decline" })
        }
        "applyPatchApproval" | "execCommandApproval" => json!({ "decision": "denied" }),
        "mcpServer/elicitation/request" => json!({ "action": "decline" }),
        "item/tool/requestUserInput" => json!({ "answers": {} }),
        "item/tool/call" => json!({ "contentItems": [], "success": false }),
        _ => return error_response(id, &format!("Mood Code does not handle `{method}`")),
    };
    response(id, result)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn frames_requests_and_notifications() {
        let line: Value = serde_json::from_str(&request(
            7,
            "turn/interrupt",
            json!({ "threadId": "t", "turnId": "u" }),
        ))
        .unwrap();
        assert_eq!(
            line,
            json!({ "jsonrpc": "2.0", "id": 7, "method": "turn/interrupt", "params": { "threadId": "t", "turnId": "u" } })
        );
        assert_eq!(
            serde_json::from_str::<Value>(&notification("initialized")).unwrap(),
            json!({ "jsonrpc": "2.0", "method": "initialized" })
        );
    }

    #[test]
    fn parses_real_server_lines() {
        // Captured from codex-cli 0.172.0 `app-server`.
        assert_eq!(
            parse(r#"{"id": 8, "result": {}}"#),
            Some(Incoming::Response {
                id: 8,
                result: Ok(json!({}))
            })
        );
        assert_eq!(
            parse(r#"{"id":3,"error":{"code":-32600,"message":"thread not found"}}"#),
            Some(Incoming::Response {
                id: 3,
                result: Err("thread not found".into())
            })
        );
        let Some(Incoming::Notification { method, params }) = parse(
            r#"{"method":"thread/reverted","params":{"threadId":"01a23ede-0467-7ca2-8beb-90e9b2595697"},"emittedAtMs":1796351078479}"#,
        ) else {
            panic!("expected a notification");
        };
        assert_eq!(method, "thread/reverted");
        assert_eq!(params["threadId"], "01a23ede-0467-7ca2-8beb-90e9b2595697");
        assert_eq!(
            parse(r#"{"id":"req-1","method":"item/fileChange/requestApproval","params":{}}"#),
            Some(Incoming::Request {
                id: json!("req-1"),
                method: "item/fileChange/requestApproval".into(),
                params: json!({})
            })
        );
    }

    #[test]
    fn refuses_every_server_request() {
        let decline: Value =
            serde_json::from_str(&refusal(&json!(4), "item/commandExecution/requestApproval"))
                .unwrap();
        assert_eq!(
            decline,
            json!({ "jsonrpc": "2.0", "id": 4, "result": { "decision": "decline" } })
        );
        let legacy: Value =
            serde_json::from_str(&refusal(&json!(5), "execCommandApproval")).unwrap();
        assert_eq!(legacy["result"]["decision"], "denied");
        let unknown: Value =
            serde_json::from_str(&refusal(&json!("x"), "attestation/generate")).unwrap();
        assert_eq!(unknown["id"], "x");
        assert!(unknown["error"]["message"].is_string());
    }
}
