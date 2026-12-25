use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::agents::limits::KEY_FILES;
use crate::agents::{
    Access, Catalog, CatalogAccount, CatalogCommand, CatalogModel, ImageInput, SessionOptions,
    is_safe_id, str_at,
};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Start {
    New {
        session_id: String,
    },
    Resume {
        session_id: String,
    },
    ResumeAt {
        session_id: String,
        at: String,
    },
    Fork {
        from: String,
        at: Option<String>,
        session_id: String,
    },
}

impl Start {
    pub fn session_id(&self) -> &str {
        match self {
            Self::New { session_id }
            | Self::Resume { session_id }
            | Self::ResumeAt { session_id, .. }
            | Self::Fork { session_id, .. } => session_id,
        }
    }

    pub fn has_safe_ids(&self) -> bool {
        match self {
            Self::New { session_id } | Self::Resume { session_id } => is_safe_id(session_id),
            Self::ResumeAt { session_id, at } => is_safe_id(session_id) && is_safe_id(at),
            Self::Fork {
                from,
                at,
                session_id,
            } => is_safe_id(from) && is_safe_id(session_id) && at.as_deref().is_none_or(is_safe_id),
        }
    }
}

pub fn permission_mode(access: Access) -> &'static str {
    match access {
        Access::Supervised => "default",
        Access::AutoEdits => "acceptEdits",
        Access::Auto => "auto",
        Access::Full => "bypassPermissions",
    }
}

// With these three tools there is nothing left that can write or run a command, whatever is allowed elsewhere.
const LOCKED_TOOLS: [&str; 2] = ["--tools", "Read,Grep,Glob"];
const LOCKED_WEB_TOOLS: [&str; 2] = ["--tools", "Read,Grep,Glob,WebSearch,WebFetch"];

// A file the builder wrote (project settings, hooks, MCP servers) must not reach the session that judges the builder.
const LOCKED_ARGS: [&str; 4] = [
    "--strict-mcp-config",
    "--setting-sources",
    "user",
    "--disable-slash-commands",
];

// What a session may do without asking the owner.
#[derive(Debug, Clone, PartialEq)]
pub enum Guard {
    Open,
    // For someone else: reading outside its folders asks, except in `read_dirs`.
    Limited {
        read_dirs: Vec<PathBuf>,
        // A file of the owner that is closed to it is in reach of `cat` and `grep`, which run without asking inside the folder.
        holds_secrets: bool,
        // The owner's ignored files with other names.
        closed: Vec<PathBuf>,
    },
    ReadOnly,
}

// The person's settings, hooks, plugins, skills and MCP servers can each let something run without asking. The empty list
// of setting sources loads none of the settings files, not even one an agent left in the session's folder.
const GUARDED_ARGS: [&str; 4] = [
    "--strict-mcp-config",
    "--setting-sources",
    "",
    "--disable-slash-commands",
];

const READ_ONLY_ARGS: [&str; 4] = [
    "--tools",
    "Read,Glob,Grep,Bash",
    "--disallowedTools",
    "Edit,Write,MultiEdit,NotebookEdit",
];

// Rules are written like lines of a `.gitignore`, where these characters mean something else.
fn in_rule(path: &Path) -> String {
    let mut text = String::new();
    for char in path.to_string_lossy().chars() {
        if matches!(char, '*' | '?' | '[' | ']' | '\\') {
            text.push('\\');
        }
        text.push(char);
    }
    text
}

pub fn launch_args(start: &Start, options: &SessionOptions, guard: &Guard) -> Vec<String> {
    let mut args: Vec<String> = [
        "-p",
        "--input-format",
        "stream-json",
        "--output-format",
        "stream-json",
        "--verbose",
        "--include-partial-messages",
        "--replay-user-messages",
        "--permission-mode",
        permission_mode(options.access),
        "--permission-prompt-tool",
        "stdio",
    ]
    .map(String::from)
    .to_vec();
    // Never for someone else: they could have it carry what it reads to a page of theirs.
    let reads_web = options.reads_web && *guard == Guard::Open;
    if options.read_only {
        let tools = if reads_web {
            LOCKED_WEB_TOOLS
        } else {
            LOCKED_TOOLS
        };
        args.extend(tools.map(String::from));
    }
    // Only absolute paths reach here (host checks), so none can be read as a flag.
    if !options.extra_dirs.is_empty() {
        args.push("--add-dir".into());
        args.extend(options.extra_dirs.iter().cloned());
    }
    if let Some(model) = &options.model {
        args.extend(["--model".into(), model.clone()]);
    }
    if let Some(effort) = &options.effort {
        args.extend(["--effort".into(), effort.clone()]);
    }
    // Fast mode only counts as opted in from flag settings; without it `initialize` says `sdk_opt_in_required`.
    // Without `showThinkingSummaries` the CLI sends thinking blocks with empty text.
    let mut settings = json!({ "showThinkingSummaries": true });
    if options.fast {
        settings["fastMode"] = json!(true);
    }
    if options.leave_out_credits {
        // Claude Code 2.1.357 also takes `false` here, but older versions reject it.
        settings["attribution"] = json!({ "commit": "", "pr": "", "sessionUrl": false });
    }
    // Grep and Glob ask nobody about a file that only an `ask` rule names, so these are denied. `//` starts at the disk's
    // root: a pattern without it holds only in the folder the session runs in.
    if *guard != Guard::Open || options.read_only {
        let mut denied: Vec<String> = vec!["Read(//**/.env*)".into()];
        if let Guard::Limited { closed, .. } = guard {
            for path in closed {
                let path = in_rule(path);
                denied.extend([format!("Read(/{path})"), format!("Read(/{path}/**)")]);
            }
        }
        // What it reads could go out with the address of a page.
        if reads_web {
            denied.extend(KEY_FILES.map(|name| format!("Read(//**/{name})")));
        }
        // It has no git, and the plain files in there name branches, commits and folders of other worktrees.
        if options.read_only && matches!(guard, Guard::Limited { .. }) {
            denied.extend(["Read(//**/.git)", "Read(//**/.git/**)"].map(String::from));
        }
        settings["permissions"]["deny"] = json!(denied);
    }
    // Nobody answers a locked session, so what it may do has to be allowed from the start.
    if options.read_only && reads_web {
        settings["permissions"]["allow"] = json!(["WebSearch", "WebFetch"]);
        settings["autoMemoryEnabled"] = json!(false);
    }
    // Claude Code runs commands it knows to be read-only without asking, unless a rule says to ask.
    match guard {
        Guard::Open => {}
        // `//` starts an absolute path in a rule. `ps` prints what other programs were started with.
        Guard::Limited {
            read_dirs,
            holds_secrets,
            ..
        } => {
            settings["autoMemoryEnabled"] = json!(false);
            settings["permissions"]["allow"] = read_dirs
                .iter()
                .map(|dir| json!(format!("Read(/{}/**)", dir.display())))
                .collect();
            settings["permissions"]["ask"] =
                json!([if *holds_secrets { "Bash" } else { "Bash(ps:*)" }]);
        }
        Guard::ReadOnly => settings["permissions"]["ask"] = json!(["Bash"]),
    }
    args.extend(["--settings".into(), settings.to_string()]);
    // Nobody answers a locked session, so without the owner's own allow rules it reads nothing outside its folder.
    if *guard != Guard::Open || reads_web {
        args.extend(GUARDED_ARGS.map(String::from));
    } else if options.read_only {
        args.extend(LOCKED_ARGS.map(String::from));
    }
    if *guard == Guard::ReadOnly {
        args.extend(READ_ONLY_ARGS.map(String::from));
    }
    match start {
        Start::New { session_id } => args.extend(["--session-id".into(), session_id.clone()]),
        // The `=` form keeps an id that starts with `-` from being read as another flag.
        Start::Resume { session_id } => args.push(format!("--resume={session_id}")),
        Start::ResumeAt { session_id, at } => args.extend([
            format!("--resume={session_id}"),
            format!("--resume-session-at={at}"),
        ]),
        Start::Fork {
            from,
            at,
            session_id,
        } => {
            args.extend([format!("--resume={from}"), "--fork-session".into()]);
            if let Some(at) = at {
                args.push(format!("--resume-session-at={at}"));
            }
            args.extend(["--session-id".into(), session_id.clone()]);
        }
    }
    args
}

const SUGGESTION_ARGS: [&str; 2] = ["--prompt-suggestions", "true"];

// Claude Code ends with "unknown option" on a flag it does not know, so an older one must not get this one.
pub fn suggestion_args(
    options: &SessionOptions,
    guard: &Guard,
    help: &str,
) -> &'static [&'static str] {
    let is_known = help
        .split_whitespace()
        .any(|word| word == SUGGESTION_ARGS[0]);
    if options.suggest_prompts && !options.read_only && *guard == Guard::Open && is_known {
        &SUGGESTION_ARGS
    } else {
        &[]
    }
}

pub fn control_request(request_id: &str, request: Value) -> String {
    json!({ "type": "control_request", "request_id": request_id, "request": request }).to_string()
}

// The null `effortLevel` of the default effort is needed: it drops the flag-settings effort, so the model's
// default applies again.
pub fn flag_settings(options: &SessionOptions) -> Value {
    let settings = json!({
        "fastMode": options.fast,
        "ultracode": options.ultracode,
        "effortLevel": options.effort,
        "showThinkingSummaries": true,
    });
    json!({ "subtype": "apply_flag_settings", "settings": settings })
}

// The CLI waits for an answer to every control request it sends, so unknown ones must still be answered.
pub fn refuse_control_request(request_id: &str, subtype: &str) -> String {
    let response = json!({
        "subtype": "error",
        "request_id": request_id,
        "error": format!("Mood Code does not handle `{subtype}` requests")
    });
    json!({ "type": "control_response", "response": response }).to_string()
}

pub const DENY_MESSAGE_AT: &str = "/response/response/message";

// An allow must carry the tool input back (`updatedInput`), or the CLI runs the tool with an empty one.
pub fn permission_reply(request_id: &str, allow: bool, input: &Value) -> String {
    let decision = if allow {
        json!({ "behavior": "allow", "updatedInput": input })
    } else {
        json!({ "behavior": "deny", "message": "The user denied this action." })
    };
    json!({
        "type": "control_response",
        "response": { "subtype": "success", "request_id": request_id, "response": decision }
    })
    .to_string()
}

pub fn user_message(uuid: &str, text: &str, images: &[ImageInput]) -> String {
    let mut content: Vec<Value> = images
        .iter()
        .map(|image| {
            json!({
                "type": "image",
                "source": { "type": "base64", "media_type": image.media_type, "data": image.data_base64 }
            })
        })
        .collect();
    if !text.is_empty() || content.is_empty() {
        content.push(json!({ "type": "text", "text": text }));
    }
    json!({
        "type": "user",
        "uuid": uuid,
        "session_id": "",
        "parent_tool_use_id": null,
        "message": { "role": "user", "content": content }
    })
    .to_string()
}

#[derive(Debug, PartialEq)]
pub enum Incoming {
    ControlResponse {
        request_id: String,
        result: Result<Value, String>,
    },
    ControlRequest {
        request_id: String,
        subtype: String,
        request: Value,
    },
    ControlCancel {
        request_id: String,
    },
    Stream(Value),
}

pub fn classify(line: &str) -> Option<Incoming> {
    let value: Value = serde_json::from_str(line).ok()?;
    match value["type"].as_str()? {
        "control_response" => {
            let response = &value["response"];
            let request_id = str_at(response, "/request_id")?;
            let result = match response["subtype"].as_str() {
                Some("success") => Ok(response.get("response").cloned().unwrap_or(Value::Null)),
                _ => Err(str_at(response, "/error")
                    .unwrap_or_else(|| "The agent CLI refused the request".into())),
            };
            Some(Incoming::ControlResponse { request_id, result })
        }
        "control_request" => Some(Incoming::ControlRequest {
            request_id: str_at(&value, "/request_id")?,
            subtype: str_at(&value, "/request/subtype").unwrap_or_default(),
            request: value.get("request").cloned().unwrap_or(Value::Null),
        }),
        "control_cancel_request" => Some(Incoming::ControlCancel {
            request_id: str_at(&value, "/request_id")?,
        }),
        "keep_alive" => None,
        _ => Some(Incoming::Stream(value)),
    }
}

pub fn catalog(initialize: &Value) -> Catalog {
    let models = initialize["models"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|model| {
            Some(CatalogModel {
                id: str_at(model, "/value")?,
                display_name: str_at(model, "/displayName")?,
                description: str_at(model, "/description").unwrap_or_default(),
                efforts: model["supportedEffortLevels"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter_map(|level| level.as_str().map(str::to_string))
                    .collect(),
                default_effort: None,
                supports_fast: model["supportsFastMode"].as_bool().unwrap_or(false),
            })
        })
        .collect();
    let commands = initialize["commands"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|command| {
            Some(CatalogCommand {
                name: str_at(command, "/name")?,
                description: str_at(command, "/description").unwrap_or_default(),
                argument_hint: str_at(command, "/argumentHint").unwrap_or_default(),
            })
        })
        .collect();
    let account = initialize
        .get("account")
        .filter(|account| account.is_object())
        .map(|account| CatalogAccount {
            email: str_at(account, "/email"),
            plan: str_at(account, "/subscriptionType"),
        });
    Catalog {
        models,
        commands,
        account,
        fast_unavailable: initialize["fast_mode_disabled_reason"]
            .as_str()
            .and_then(fast_unavailable),
    }
}

// Codes from the CLI's `FastModeDisabledReason`; the wording follows the CLI's own messages.
fn fast_unavailable(reason: &str) -> Option<String> {
    let message = match reason {
        // Not a verdict on the account: the first means fast mode was not asked for, the second is still checking.
        "sdk_opt_in_required" | "pending" => return None,
        "free" => "Fast mode needs a paid plan",
        "preference" => "Fast mode is turned off in the Claude settings",
        "extra_usage_disabled" => "Fast mode needs extra usage, which is off for this account",
        "network_error" => "Fast mode is unavailable due to network connectivity issues",
        "not_first_party" => "Fast mode is not available on this provider",
        "disabled_by_env" => "Fast mode is not available",
        "model_not_allowed" => "This model is not in your organization's allowed models",
        _ => "Fast mode is currently unavailable",
    };
    Some(message.into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_read_only_launch_has_no_tool_that_writes_and_no_settings_from_the_project() {
        let start = Start::New {
            session_id: "s".into(),
        };
        let locked = SessionOptions {
            access: Access::Full,
            ultracode: true,
            extra_dirs: vec!["/work/tree".into()],
            ..SessionOptions::default()
        }
        .locked();
        let args = launch_args(&start, &locked, &Guard::Open);
        let after = |flag: &str| {
            let at = args.iter().position(|arg| arg == flag).unwrap();
            args[at + 1].clone()
        };
        assert_eq!(after("--tools"), "Read,Grep,Glob");
        assert_eq!(after("--setting-sources"), "user");
        assert_eq!(after("--permission-mode"), "default");
        assert_eq!(after("--add-dir"), "/work/tree");
        assert!(args.iter().any(|arg| arg == "--strict-mcp-config"));
        assert!(!locked.ultracode);
        let normal = launch_args(&start, &options(), &Guard::Open);
        assert!(!normal.iter().any(|arg| arg == "--tools"));

        // For someone else's job it reads without the person's settings too.
        let limited = Guard::Limited {
            read_dirs: Vec::new(),
            holds_secrets: false,
            closed: Vec::new(),
        };
        let args = launch_args(&start, &locked, &limited);
        let count = |flag: &str| args.iter().filter(|arg| *arg == flag).count();
        assert_eq!((count("--tools"), count("--setting-sources")), (1, 1));
        let sources = args.iter().position(|arg| arg == "--setting-sources");
        assert_eq!(args[sources.unwrap() + 1], "");
        let settings = args.iter().position(|arg| arg == "--settings").unwrap();
        let settings: Value = serde_json::from_str(&args[settings + 1]).unwrap();
        assert_eq!(
            settings["permissions"]["deny"],
            json!(["Read(//**/.env*)", "Read(//**/.git)", "Read(//**/.git/**)"])
        );
    }

    #[test]
    fn a_research_job_reads_the_web_and_still_cannot_write() {
        let start = Start::New {
            session_id: "s".into(),
        };
        let options = SessionOptions {
            reads_web: true,
            access: Access::Full,
            ..SessionOptions::default()
        }
        .locked();
        let args = launch_args(&start, &options, &Guard::Open).join("\n");
        assert!(args.contains("Read(//**/*.pem)") && args.contains("Read(//**/.ssh/**)"));
        assert!(args.contains(&GUARDED_ARGS.join("\n")));
        let parts = |guard: &Guard| {
            let args = launch_args(&start, &options, guard);
            let after = |flag: &str| {
                let at = args.iter().position(|arg| arg == flag).unwrap();
                args[at + 1].clone()
            };
            let settings: Value = serde_json::from_str(&after("--settings")).unwrap();
            (after("--tools"), settings["permissions"]["allow"].clone())
        };
        assert_eq!(
            parts(&Guard::Open),
            (
                "Read,Grep,Glob,WebSearch,WebFetch".into(),
                json!(["WebSearch", "WebFetch"])
            )
        );
        let limited = Guard::Limited {
            read_dirs: Vec::new(),
            holds_secrets: false,
            closed: Vec::new(),
        };
        assert_eq!(parts(&limited), ("Read,Grep,Glob".into(), json!([])));
    }

    fn options() -> SessionOptions {
        SessionOptions {
            model: Some("haiku".into()),
            effort: Some("low".into()),
            fast: false,
            ultracode: true,
            access: Access::Supervised,
            extra_dirs: vec!["/tmp/a b".into()],
            leave_out_credits: false,
            suggest_prompts: false,
            read_only: false,
            reads_web: false,
        }
    }

    #[test]
    fn a_read_only_session_loads_nobodys_rules_and_asks_before_every_command() {
        let start = Start::New {
            session_id: "s1".into(),
        };
        let args = launch_args(&start, &SessionOptions::default(), &Guard::ReadOnly);
        let after = |name: &str| {
            let at = args.iter().position(|arg| arg == name).unwrap();
            args[at + 1].as_str()
        };
        assert_eq!(after("--setting-sources"), "");
        assert_eq!(after("--tools"), "Read,Glob,Grep,Bash");
        assert!(args.contains(&"--strict-mcp-config".into()));
        assert!(args.contains(&"--disable-slash-commands".into()));
        let settings: Value = serde_json::from_str(after("--settings")).unwrap();
        assert_eq!(settings["permissions"]["ask"], json!(["Bash"]));
        assert_eq!(args.iter().filter(|arg| *arg == "--settings").count(), 1);
    }

    #[test]
    fn credits_are_left_out_only_when_asked() {
        let settings = |leave_out_credits| {
            let options = SessionOptions {
                leave_out_credits,
                ..SessionOptions::default()
            };
            let start = Start::New {
                session_id: "s1".into(),
            };
            let args = launch_args(&start, &options, &Guard::Open);
            let at = args.iter().position(|arg| arg == "--settings").unwrap();
            serde_json::from_str::<Value>(&args[at + 1]).unwrap()
        };
        assert_eq!(settings(false).get("attribution"), None);
        assert_eq!(
            settings(true)["attribution"],
            json!({ "commit": "", "pr": "", "sessionUrl": false })
        );
    }

    #[test]
    fn a_session_for_someone_else_leaves_the_owners_rules_and_servers_out() {
        let start = Start::New {
            session_id: "s1".into(),
        };
        let guard = Guard::Limited {
            read_dirs: vec![PathBuf::from("/vault/bots/moss/skills")],
            holds_secrets: true,
            closed: vec![PathBuf::from("/code/shop/app/[id]/keys.json")],
        };
        let args = launch_args(&start, &SessionOptions::default(), &guard);
        let after = |flag: &str| args[args.iter().position(|arg| arg == flag).unwrap() + 1].clone();
        assert_eq!(after("--setting-sources"), "");
        assert!(args.contains(&"--strict-mcp-config".into()));
        assert!(!args.contains(&"--tools".into()));
        let settings: Value = serde_json::from_str(&after("--settings")).unwrap();
        assert_eq!(
            settings["permissions"]["allow"],
            json!(["Read(//vault/bots/moss/skills/**)"])
        );
        assert_eq!(settings["permissions"]["ask"], json!(["Bash"]));
        assert_eq!(
            settings["permissions"]["deny"],
            json!([
                "Read(//**/.env*)",
                r"Read(//code/shop/app/\[id\]/keys.json)",
                r"Read(//code/shop/app/\[id\]/keys.json/**)"
            ])
        );
    }

    #[test]
    fn no_session_that_works_for_others_or_only_reads_can_print_an_env_file() {
        let start = Start::New {
            session_id: "s1".into(),
        };
        let limited = |holds_secrets| Guard::Limited {
            read_dirs: Vec::new(),
            holds_secrets,
            closed: Vec::new(),
        };
        let free = SessionOptions::default();
        let locked = SessionOptions::default().locked();
        for (who, options, guard) in [
            ("a bot's turn for someone else", &free, limited(false)),
            ("the same beside a .env file", &free, limited(true)),
            ("a bot looking around", &free, Guard::ReadOnly),
            ("a job's reviewer or planner", &locked, Guard::Open),
            (
                "the reviewer of someone else's job",
                &locked,
                limited(false),
            ),
            ("the answer to a question", &locked, limited(true)),
        ] {
            let args = launch_args(&start, options, &guard);
            let at = args.iter().position(|arg| arg == "--settings").unwrap();
            let settings: Value = serde_json::from_str(&args[at + 1]).unwrap();
            let mut denied = vec!["Read(//**/.env*)"];
            if options.read_only && guard != Guard::Open {
                denied.extend(["Read(//**/.git)", "Read(//**/.git/**)"]);
            }
            assert_eq!(settings["permissions"]["deny"], json!(denied), "{who}");
        }
        let own = launch_args(&start, &free, &Guard::Open).join(" ");
        assert!(!own.contains("permissions"));
    }

    #[test]
    fn launch_args_cover_each_start() {
        let args = launch_args(
            &Start::New {
                session_id: "s1".into(),
            },
            &options(),
            &Guard::Open,
        );
        assert_eq!(
            args.join(" "),
            "-p --input-format stream-json --output-format stream-json --verbose \
             --include-partial-messages --replay-user-messages --permission-mode default \
             --permission-prompt-tool stdio --add-dir /tmp/a b --model haiku --effort low \
             --settings {\"showThinkingSummaries\":true} --session-id s1"
        );
        let fork = launch_args(
            &Start::Fork {
                from: "a".into(),
                at: Some("u9".into()),
                session_id: "b".into(),
            },
            &SessionOptions::default(),
            &Guard::Open,
        );
        assert!(
            fork.join(" ")
                .ends_with(r#"--permission-prompt-tool stdio --settings {"showThinkingSummaries":true} --resume=a --fork-session --resume-session-at=u9 --session-id b"#)
        );
        let rewind = launch_args(
            &Start::ResumeAt {
                session_id: "a".into(),
                at: "u3".into(),
            },
            &SessionOptions::default(),
            &Guard::Open,
        );
        assert!(
            rewind
                .join(" ")
                .ends_with("--resume=a --resume-session-at=u3")
        );
        let fast = launch_args(
            &Start::Resume {
                session_id: "a".into(),
            },
            &SessionOptions {
                fast: true,
                ..SessionOptions::default()
            },
            &Guard::Open,
        );
        assert!(
            fast.join(" ").ends_with(
                r#"--settings {"showThinkingSummaries":true,"fastMode":true} --resume=a"#
            )
        );
    }

    #[test]
    fn fast_mode_reasons_from_real_initialize_responses() {
        // claude 2.1.335 without the flag setting, then with it on an account whose extra usage is off.
        let unasked =
            json!({ "fast_mode_state": "off", "fast_mode_disabled_reason": "sdk_opt_in_required" });
        assert_eq!(catalog(&unasked).fast_unavailable, None);
        let refused = json!({ "fast_mode_state": "off", "fast_mode_disabled_reason": "extra_usage_disabled" });
        assert_eq!(
            catalog(&refused).fast_unavailable.as_deref(),
            Some("Fast mode needs extra usage, which is off for this account")
        );
    }

    #[test]
    fn pending_starts_round_trip_the_saved_state_shape() {
        let saved = json!({ "kind": "fork", "from": "abc-1", "at": null, "sessionId": "def-2" });
        let start: Start = serde_json::from_value(saved.clone()).unwrap();
        assert_eq!(
            start,
            Start::Fork {
                from: "abc-1".into(),
                at: None,
                session_id: "def-2".into()
            }
        );
        assert_eq!(serde_json::to_value(&start).unwrap(), saved);
        let rewound: Start =
            serde_json::from_value(json!({ "kind": "resumeAt", "sessionId": "abc", "at": "m-1" }))
                .unwrap();
        assert!(rewound.has_safe_ids());
        let flag = Start::ResumeAt {
            session_id: "abc".into(),
            at: "--dangerously-skip-permissions".into(),
        };
        assert!(!flag.has_safe_ids());
    }

    #[test]
    fn envelopes_match_the_cli_protocol() {
        let line = control_request("r1", json!({ "subtype": "interrupt" }));
        assert_eq!(
            serde_json::from_str::<Value>(&line).unwrap(),
            json!({ "type": "control_request", "request_id": "r1", "request": { "subtype": "interrupt" } })
        );
        let flags: Value = flag_settings(&options());
        assert_eq!(
            flags,
            json!({ "subtype": "apply_flag_settings", "settings": { "fastMode": false, "ultracode": true, "effortLevel": "low", "showThinkingSummaries": true } })
        );
        // claude 2.1.335 then reports `applied.effort` from get_settings back at the model default.
        let reset: Value = flag_settings(&SessionOptions {
            effort: None,
            ..options()
        });
        assert_eq!(reset["settings"]["effortLevel"], Value::Null);
        let user: Value = serde_json::from_str(&user_message(
            "u1",
            "look",
            &[ImageInput {
                media_type: "image/png".into(),
                data_base64: "AAA".into(),
            }],
        ))
        .unwrap();
        assert_eq!(user["uuid"], "u1");
        assert_eq!(
            user["message"]["content"][0]["source"]["media_type"],
            "image/png"
        );
        assert_eq!(
            user["message"]["content"][1],
            json!({ "type": "text", "text": "look" })
        );
        let deny: Value = serde_json::from_str(&permission_reply("c1", false, &json!({}))).unwrap();
        assert_eq!(deny["response"]["response"]["behavior"], "deny");
        assert!(deny.pointer(DENY_MESSAGE_AT).is_some_and(Value::is_string));
        let allow: Value =
            serde_json::from_str(&permission_reply("c3", true, &json!({ "command": "ls" })))
                .unwrap();
        assert_eq!(
            allow["response"],
            json!({ "subtype": "success", "request_id": "c3", "response": { "behavior": "allow", "updatedInput": { "command": "ls" } } })
        );
        let error: Value = serde_json::from_str(&refuse_control_request("c2", "hook")).unwrap();
        assert_eq!(error["response"]["subtype"], "error");
        assert_eq!(error["response"]["request_id"], "c2");
    }

    #[test]
    fn classifies_real_control_responses() {
        // Captured from claude 2.1.335.
        assert_eq!(
            classify(
                r#"{"type":"control_response","response":{"subtype":"success","request_id":"sq","response":{"response":"Four","synthetic":false}}}"#
            ),
            Some(Incoming::ControlResponse {
                request_id: "sq".into(),
                result: Ok(json!({ "response": "Four", "synthetic": false }))
            })
        );
        assert_eq!(
            classify(
                r#"{"type":"control_response","response":{"subtype":"success","request_id":"fs"}}"#
            ),
            Some(Incoming::ControlResponse {
                request_id: "fs".into(),
                result: Ok(Value::Null)
            })
        );
        assert_eq!(
            classify(
                r#"{"type":"control_request","request_id":"x","request":{"subtype":"can_use_tool","tool_name":"Write"}}"#
            ),
            Some(Incoming::ControlRequest {
                request_id: "x".into(),
                subtype: "can_use_tool".into(),
                request: json!({ "subtype": "can_use_tool", "tool_name": "Write" })
            })
        );
        assert_eq!(
            classify(r#"{"type":"control_cancel_request","request_id":"x"}"#),
            Some(Incoming::ControlCancel {
                request_id: "x".into()
            })
        );
    }

    #[test]
    fn catalog_from_real_initialize() {
        // Trimmed from a real `initialize` response of claude 2.1.335.
        let init: Value = serde_json::from_str(
            r#"{"commands":[{"name":"btw","description":"Ask a side question","argumentHint":"<question>"}],
            "models":[{"value":"haiku","resolvedModel":"claude-haiku-5-5","displayName":"Haiku 5.5","description":"Fastest for quick answers","supportsEffort":true,"supportedEffortLevels":["low","medium","high","xhigh","max"],"supportsAdaptiveThinking":true,"supportsAutoMode":true,"supportsThinkingOff":false},
            {"value":"opus","resolvedModel":"claude-opus-5-5","displayName":"Opus 5.5","description":"For complex work and everyday tasks","supportsEffort":true,"supportedEffortLevels":["low","medium","high","xhigh","max"],"supportsFastMode":true},
            {"value":"claude-haiku-4-5-20251001","displayName":"Haiku 4.5","description":"Fastest for quick answers","overflow":true,"supportsThinkingOff":true}],
            "account":{"email":"a@b.c","organization":"Org","subscriptionType":"Claude Max","apiProvider":"firstParty"},
            "fast_mode_state":"off"}"#,
        )
        .unwrap();
        let catalog = catalog(&init);
        assert_eq!(catalog.models.len(), 3);
        assert_eq!(catalog.models[0].efforts.len(), 5);
        assert!(!catalog.models[0].supports_fast);
        assert!(catalog.models[1].supports_fast);
        assert!(catalog.models[2].efforts.is_empty());
        assert_eq!(catalog.commands[0].argument_hint, "<question>");
        assert_eq!(
            catalog.account,
            Some(CatalogAccount {
                email: Some("a@b.c".into()),
                plan: Some("Claude Max".into())
            })
        );
    }

    #[test]
    fn asks_for_suggestions_only_in_an_open_thread_with_a_cli_that_knows_the_flag() {
        let help = "  --prompt-suggestions [value]   Turn on prompt suggestions.";
        let options = SessionOptions {
            suggest_prompts: true,
            ..SessionOptions::default()
        };
        assert_eq!(
            suggestion_args(&options, &Guard::Open, help),
            ["--prompt-suggestions", "true"]
        );
        let none: [&str; 0] = [];
        assert_eq!(suggestion_args(&options, &Guard::Open, ""), none);
        assert_eq!(
            suggestion_args(&options, &Guard::Open, "--prompt-suggestions-model"),
            none
        );
        assert_eq!(suggestion_args(&options, &Guard::ReadOnly, help), none);
        assert_eq!(
            suggestion_args(&SessionOptions::default(), &Guard::Open, help),
            none
        );
        assert_eq!(suggestion_args(&options.locked(), &Guard::Open, help), none);
    }
}
