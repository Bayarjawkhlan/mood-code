mod kind;
mod parse;
mod protocol;
pub mod transcript;

use std::collections::{HashMap, VecDeque};
use std::path::Path;
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde_json::{Value, json};
use tokio::io::{AsyncWriteExt, BufReader};
use tokio::sync::{mpsc, oneshot};

pub use kind::Kind;
pub use protocol::{Guard, Start, catalog};

use self::parse::StreamParser;
use self::protocol::Incoming;
use super::approval::{self, Answerer, Ask, PendingApproval, Replies};
use super::ledger::SharedLedger;
use super::provider::Runtime;
use super::question::{self, PendingQuestion};
use super::{Access, ImageInput, SessionEvent, SessionOptions, SinkSlot};
use crate::error::{AppError, AppResult};

const INITIALIZE_TIMEOUT: Duration = Duration::from_secs(60);
const CONTROL_TIMEOUT: Duration = Duration::from_secs(15);
const SIDE_QUESTION_TIMEOUT: Duration = Duration::from_secs(180);
const STDERR_LINES: usize = 40;

type Pending = Arc<Mutex<HashMap<String, oneshot::Sender<Result<Value, String>>>>>;
type StderrTail = Arc<Mutex<VecDeque<String>>>;

// The part of a process that can be used without holding the session lock (side questions, interrupts).
pub struct Control {
    stdin: mpsc::UnboundedSender<String>,
    pending: Pending,
    stderr: StderrTail,
    alive: AtomicBool,
    next_request: AtomicU64,
    background_tasks: AtomicUsize,
}

pub struct ClaudeProcess {
    pid: Option<u32>,
    control: Arc<Control>,
    closing: Arc<AtomicBool>,
    kill: Option<oneshot::Sender<()>>,
    options: SessionOptions,
    launched_dirs: Vec<String>,
    asked_for_suggestions: bool,
    launched_full: bool,
}

pub struct Spawned {
    pub process: ClaudeProcess,
    pub initialize: Value,
}

pub struct Launch<'a> {
    pub runtime: &'a Runtime,
    pub cwd: &'a Path,
    pub start: &'a Start,
    pub options: &'a SessionOptions,
    // Flags from outside the provider, such as the memory server's `--mcp-config`.
    pub extra_args: &'a [String],
    pub guard: Guard,
}

impl ClaudeProcess {
    pub async fn spawn(
        launch: Launch<'_>,
        ledger: SharedLedger,
        sink: SinkSlot,
    ) -> AppResult<Spawned> {
        let help = if launch.options.suggest_prompts {
            launch.runtime.help_text().await
        } else {
            String::new()
        };
        let mut command = launch.runtime.command();
        command
            .args(protocol::launch_args(
                launch.start,
                launch.options,
                &launch.guard,
            ))
            .args(protocol::suggestion_args(
                launch.options,
                &launch.guard,
                &help,
            ))
            .args(launch.extra_args)
            .current_dir(launch.cwd)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true);
        // Its own group, so a stop also ends the shell commands Claude Code started.
        crate::system::process::in_own_group(&mut command);
        let mut child = command
            .spawn()
            .map_err(|error| AppError::msg(format!("Could not start Claude Code: {error}")))?;
        let pid = child.id();
        let (Some(mut stdin), Some(stdout), Some(stderr)) =
            (child.stdin.take(), child.stdout.take(), child.stderr.take())
        else {
            return Err(AppError::msg("Claude Code started without its pipes"));
        };

        let (stdin_tx, mut stdin_rx) = mpsc::unbounded_channel::<String>();
        tokio::spawn(async move {
            while let Some(line) = stdin_rx.recv().await {
                if stdin.write_all(line.as_bytes()).await.is_err()
                    || stdin.write_all(b"\n").await.is_err()
                    || stdin.flush().await.is_err()
                {
                    break;
                }
            }
        });

        let stderr_tail: StderrTail = Arc::default();
        let tail = stderr_tail.clone();
        tokio::spawn(async move {
            let mut lines = crate::system::process::lossy_lines(BufReader::new(stderr));
            while let Ok(Some(line)) = lines.next_line().await {
                if let Ok(mut tail) = tail.lock() {
                    if tail.len() == STDERR_LINES {
                        tail.pop_front();
                    }
                    tail.push_back(line);
                }
            }
        });

        let (kill_tx, kill_rx) = oneshot::channel::<()>();
        tokio::spawn(async move {
            tokio::select! {
                _ = child.wait() => {}
                _ = kill_rx => {
                    crate::system::process::kill_group(pid);
                    let _ = child.kill().await;
                }
            }
        });

        let process = Self {
            pid,
            control: Arc::new(Control {
                stdin: stdin_tx,
                pending: Pending::default(),
                stderr: stderr_tail,
                alive: AtomicBool::new(true),
                next_request: AtomicU64::new(1),
                background_tasks: AtomicUsize::new(0),
            }),
            closing: Arc::new(AtomicBool::new(false)),
            kill: Some(kill_tx),
            options: launch.options.clone(),
            launched_dirs: launch.options.extra_dirs.clone(),
            asked_for_suggestions: launch.options.suggest_prompts,
            launched_full: launch.options.access == Access::Full,
        };
        let parser = StreamParser::new(
            launch.runtime.reference.clone(),
            Some(launch.start.session_id().to_string()),
        );
        process.read_stdout(stdout, parser, ledger, sink);

        let initialize = process
            .control
            .request(json!({ "subtype": "initialize" }), INITIALIZE_TIMEOUT)
            .await?;
        if launch.options.ultracode {
            process
                .control
                .request(protocol::flag_settings(launch.options), CONTROL_TIMEOUT)
                .await?;
        }
        Ok(Spawned {
            process,
            initialize,
        })
    }

    fn read_stdout(
        &self,
        stdout: tokio::process::ChildStdout,
        mut parser: StreamParser,
        ledger: SharedLedger,
        sink: SinkSlot,
    ) {
        let control = self.control.clone();
        let closing = self.closing.clone();
        tokio::spawn(async move {
            let Control {
                stdin,
                pending,
                stderr,
                alive,
                background_tasks,
                ..
            } = &*control;
            let mut lines = crate::system::process::lossy_lines(BufReader::new(stdout));
            while let Ok(Some(line)) = lines.next_line().await {
                match protocol::classify(&line) {
                    Some(Incoming::ControlResponse { request_id, result }) => {
                        let waiter = pending
                            .lock()
                            .ok()
                            .and_then(|mut map| map.remove(&request_id));
                        if let Some(waiter) = waiter {
                            let _ = waiter.send(result);
                        }
                    }
                    Some(Incoming::ControlRequest {
                        request_id,
                        subtype,
                        request,
                    }) => {
                        if subtype == "can_use_tool" {
                            ask_permission(&request_id, &request, stdin, &ledger, &sink);
                        } else {
                            let _ =
                                stdin.send(protocol::refuse_control_request(&request_id, &subtype));
                        }
                    }
                    Some(Incoming::ControlCancel { request_id }) => {
                        let (approval, question) = {
                            let mut state = ledger.lock();
                            (
                                state.approvals.remove(&request_id).is_some(),
                                state.questions.remove(&request_id).is_some(),
                            )
                        };
                        if approval {
                            approval::log_answer(
                                &sink.thread_id(),
                                &request_id,
                                None,
                                Answerer::Cli,
                            );
                            sink.emit(SessionEvent::ApprovalResolved {
                                request_id,
                                decision: None,
                            });
                        } else if question {
                            sink.emit(SessionEvent::QuestionResolved {
                                request_id,
                                answers: None,
                            });
                        }
                    }
                    Some(Incoming::Stream(value)) => {
                        for event in apply_parsed(parser.parse(&value), &ledger) {
                            sink.emit(event);
                        }
                        background_tasks.store(parser.background_tasks(), Ordering::SeqCst);
                    }
                    None => {}
                }
            }

            alive.store(false, Ordering::SeqCst);
            if let Ok(mut map) = pending.lock() {
                map.clear();
            }
            for event in approval::expire_all(&ledger) {
                sink.emit(event);
            }
            if closing.load(Ordering::SeqCst) {
                return;
            }
            let was_running = {
                let mut state = ledger.lock();
                let running = state.is_running();
                if running {
                    state.end_turn();
                }
                running
            };
            if was_running {
                let tail = tail_text(stderr);
                sink.emit(SessionEvent::Error {
                    message: if tail.is_empty() {
                        "Claude Code exited during the turn".into()
                    } else {
                        tail
                    },
                });
                sink.emit(SessionEvent::TurnDone {
                    ok: false,
                    stopped: false,
                    cost_usd: None,
                    duration_ms: None,
                });
            }
            sink.emit(SessionEvent::Exited {});
        });
    }

    pub fn control(&self) -> Arc<Control> {
        self.control.clone()
    }

    pub fn is_alive(&self) -> bool {
        self.control.alive.load(Ordering::SeqCst)
    }

    pub fn pid(&self) -> Option<u32> {
        self.pid
    }

    pub fn background_tasks(&self) -> usize {
        if self.is_alive() {
            self.control.background_tasks.load(Ordering::SeqCst)
        } else {
            0
        }
    }

    // `--add-dir` is a launch flag only, so other folders need a new process.
    pub fn launched_dirs(&self) -> &[String] {
        &self.launched_dirs
    }

    // A launch flag too. True as well when the CLI turned out not to know it, or every prompt would start it again.
    pub fn asked_for_suggestions(&self) -> bool {
        self.asked_for_suggestions
    }

    // Claude Code refuses `bypassPermissions` in a process that did not start with it.
    pub fn cannot_reach(&self, access: Access) -> bool {
        access == Access::Full && !self.launched_full
    }

    pub async fn apply_options(&mut self, options: &SessionOptions) -> AppResult<()> {
        if self.options.model != options.model {
            let model = options.model.as_deref().unwrap_or("default");
            self.control
                .request(
                    json!({ "subtype": "set_model", "model": model }),
                    CONTROL_TIMEOUT,
                )
                .await?;
        }
        if self.options.access != options.access {
            self.control.request(
                json!({ "subtype": "set_permission_mode", "mode": protocol::permission_mode(options.access) }),
                CONTROL_TIMEOUT,
            )
            .await?;
        }
        if (
            &self.options.effort,
            self.options.fast,
            self.options.ultracode,
        ) != (&options.effort, options.fast, options.ultracode)
        {
            self.control
                .request(protocol::flag_settings(options), CONTROL_TIMEOUT)
                .await?;
        }
        self.options = options.clone();
        Ok(())
    }
}

impl Control {
    pub async fn request(&self, request: Value, timeout: Duration) -> AppResult<Value> {
        let request_id = format!("mood-{}", self.next_request.fetch_add(1, Ordering::SeqCst));
        let (tx, rx) = oneshot::channel();
        self.pending
            .lock()
            .map_err(|error| AppError::msg(error.to_string()))?
            .insert(request_id.clone(), tx);
        if self
            .stdin
            .send(protocol::control_request(&request_id, request))
            .is_err()
        {
            return Err(self.exited_error().await);
        }
        match tokio::time::timeout(timeout, rx).await {
            Ok(Ok(Ok(value))) => Ok(value),
            Ok(Ok(Err(message))) => Err(AppError::msg(message)),
            Ok(Err(_)) => Err(self.exited_error().await),
            Err(_) => {
                if let Ok(mut map) = self.pending.lock() {
                    map.remove(&request_id);
                }
                Err(AppError::msg("Claude Code did not answer in time"))
            }
        }
    }

    async fn exited_error(&self) -> AppError {
        // stderr is read by its own task; give it a moment to catch the CLI's last words.
        tokio::time::sleep(Duration::from_millis(150)).await;
        let tail = tail_text(&self.stderr);
        AppError::msg(if tail.is_empty() {
            "Claude Code exited".to_string()
        } else {
            format!("Claude Code exited: {tail}")
        })
    }

    pub fn send_user(&self, message_id: &str, text: &str, images: &[ImageInput]) -> AppResult<()> {
        self.stdin
            .send(protocol::user_message(message_id, text, images))
            .map_err(|_| AppError::msg("Claude Code is not running"))
    }

    pub async fn interrupt(&self) -> AppResult<()> {
        self.request(json!({ "subtype": "interrupt" }), CONTROL_TIMEOUT)
            .await
            .map(|_| ())
    }

    pub async fn side_question(&self, question: &str) -> AppResult<String> {
        let response = self
            .request(
                json!({ "subtype": "side_question", "question": question }),
                SIDE_QUESTION_TIMEOUT,
            )
            .await?;
        Ok(response["response"]
            .as_str()
            .unwrap_or_default()
            .to_string())
    }
}

impl Drop for ClaudeProcess {
    fn drop(&mut self) {
        self.closing.store(true, Ordering::SeqCst);
        if let Some(kill) = self.kill.take() {
            let _ = kill.send(());
        }
    }
}

fn ask_permission(
    request_id: &str,
    request: &Value,
    stdin: &mpsc::UnboundedSender<String>,
    ledger: &SharedLedger,
    sink: &SinkSlot,
) {
    let tool = request["tool_name"].as_str().unwrap_or("tool").to_string();
    let input = request.get("input").cloned().unwrap_or_else(|| json!({}));
    // Checked before the remembered rules: "Allow for this thread" on a question must never answer the next one.
    if tool == question::CLAUDE_TOOL
        && let Some(event) = ask_question(request_id, &input, stdin, ledger)
    {
        sink.emit(event);
        return;
    }
    let ask = {
        let mut state = ledger.lock();
        if state
            .allowed
            .iter()
            .any(|rule| rule.allows(&tool, &input, &state.roots))
        {
            drop(state);
            let _ = stdin.send(protocol::permission_reply(request_id, true, &input));
            return;
        }
        let allow = protocol::permission_reply(request_id, true, &input);
        let facts = approval::claude_facts(&tool, &input, &state.roots);
        let asks = state.ask(
            request_id.to_string(),
            PendingApproval {
                facts,
                replies: Replies {
                    once: allow.clone(),
                    session: allow,
                    deny: protocol::permission_reply(request_id, false, &input),
                    reason_at: Some(protocol::DENY_MESSAGE_AT),
                },
                remember: approval::claude_rule(&tool, &input, &request["permission_suggestions"]),
                stdin: stdin.clone(),
            },
        );
        if !asks {
            return;
        }
        Ask {
            request_id: request_id.to_string(),
            kind: approval::claude_kind(&tool),
            detail: approval::claude_detail(&tool, &input),
            tool: request["display_name"]
                .as_str()
                .map_or_else(|| tool.clone(), str::to_string),
        }
    };
    sink.emit(ask.event());
}

fn ask_question(
    request_id: &str,
    input: &Value,
    stdin: &mpsc::UnboundedSender<String>,
    ledger: &SharedLedger,
) -> Option<SessionEvent> {
    let questions = question::claude_questions(input);
    if questions.is_empty() {
        return None;
    }
    let reply = {
        let request_id = request_id.to_string();
        let input = input.clone();
        let questions = questions.clone();
        Box::new(move |answers: Option<&[String]>| match answers {
            Some(answers) => protocol::permission_reply(
                &request_id,
                true,
                &question::claude_answered_input(&input, &questions, answers),
            ),
            None => protocol::permission_reply(&request_id, false, &input),
        })
    };
    ledger.lock().questions.insert(
        request_id.to_string(),
        PendingQuestion::new(questions.len(), reply, stdin.clone()),
    );
    Some(SessionEvent::QuestionRequested {
        request_id: request_id.to_string(),
        questions,
    })
}

fn apply_parsed(parsed: parse::Parsed, ledger: &SharedLedger) -> Vec<SessionEvent> {
    let mut state = ledger.lock();
    if let Some(head) = parsed.head {
        state.head = Some(head);
    }
    for event in &parsed.events {
        if let SessionEvent::Started {
            provider_session_id,
        } = event
        {
            state.provider_id = Some(provider_session_id.clone());
        }
    }
    if !parsed.turn_ended {
        let is_running = state.is_running();
        return parsed
            .events
            .into_iter()
            // It guessed at the message that has just been sent.
            .filter(|event| !(is_running && matches!(event, SessionEvent::PromptSuggestion { .. })))
            .collect();
    }
    let requested_stop = state.end_turn();
    drop(state);
    let expired = approval::expire_all(ledger);
    expired
        .into_iter()
        .chain(parsed.events)
        .filter(|event| !(requested_stop && matches!(event, SessionEvent::Error { .. })))
        .map(|event| match event {
            SessionEvent::TurnDone {
                ok,
                stopped,
                cost_usd,
                duration_ms,
            } => {
                let stopped = stopped || requested_stop;
                SessionEvent::TurnDone {
                    ok: ok && !stopped,
                    stopped,
                    cost_usd,
                    duration_ms,
                }
            }
            other => other,
        })
        .collect()
}

fn tail_text(tail: &StderrTail) -> String {
    tail.lock()
        .map(|lines| lines.iter().cloned().collect::<Vec<_>>().join("\n"))
        .unwrap_or_default()
        .trim()
        .to_string()
}

#[cfg(test)]
pub(super) mod tests {
    use super::*;
    use crate::agents::approval::AllowRule;

    // Captured from claude 2.1.339 launched as a Full access thread (`--permission-mode bypassPermissions
    // --permission-prompt-tool stdio`): the CLI still asks, so the Questions panel works at every access level.
    const FULL_ACCESS_QUESTION: &str = r#"{"type":"control_request","request_id":"2fff5c2d-45c6-4c36-8df2-7c82ac4ed80d","request":{"subtype":"can_use_tool","tool_name":"AskUserQuestion","display_name":"AskUserQuestion","input":{"questions":[{"question":"Which color do you choose?","header":"Color","options":[{"label":"Red","description":"Choose red."},{"label":"Blue","description":"Choose blue."}],"multiSelect":false},{"question":"Which toppings do you want?","header":"Toppings","options":[{"label":"Cheese","description":"Add cheese."},{"label":"Ham","description":"Add ham."},{"label":"Olives","description":"Add olives."}],"multiSelect":true}]},"tool_use_id":"toolu_0142oXs5bL2oAEasJQeTef77","requires_user_interaction":true}}"#;

    #[test]
    fn a_full_access_question_opens_the_panel_and_its_answer_reaches_the_cli() {
        let Some(Incoming::ControlRequest {
            request_id,
            subtype,
            request,
        }) = protocol::classify(FULL_ACCESS_QUESTION)
        else {
            panic!("not a control request");
        };
        assert_eq!(subtype, "can_use_tool");
        let ledger = SharedLedger::new(None);
        // A remembered "Allow for this thread" rule for the tool must not answer a question on the user's behalf.
        ledger
            .lock()
            .allowed
            .push(AllowRule::Tool(question::CLAUDE_TOOL.into()));
        let events = Arc::new(Mutex::new(Vec::new()));
        let sink = {
            let events = events.clone();
            SinkSlot::new(Arc::new(move |event| events.lock().unwrap().push(event)))
        };
        let (stdin, mut lines) = mpsc::unbounded_channel();
        ask_permission(&request_id, &request, &stdin, &ledger, &sink);

        assert!(lines.try_recv().is_err());
        let emitted = events.lock().unwrap().clone();
        let [SessionEvent::QuestionRequested { questions, .. }] = emitted.as_slice() else {
            panic!("expected one question request, got {emitted:?}");
        };
        assert_eq!(questions.len(), 2);
        assert!(ledger.lock().approvals.is_empty());

        let pending = ledger.lock().questions.remove(&request_id).unwrap();
        pending
            .answer(&["Blue".into(), "Cheese, Olives".into()])
            .unwrap();
        let reply: Value = serde_json::from_str(&lines.try_recv().unwrap()).unwrap();
        assert_eq!(reply["response"]["request_id"], request_id.as_str());
        assert_eq!(reply["response"]["response"]["behavior"], "allow");
        assert_eq!(
            reply["response"]["response"]["updatedInput"]["answers"],
            json!({ "Which color do you choose?": "Blue", "Which toppings do you want?": "Cheese, Olives" })
        );
    }

    #[test]
    fn a_suggestion_that_comes_after_the_next_prompt_is_dropped() {
        let ledger = SharedLedger::new(None);
        let late = || parse::Parsed {
            events: vec![SessionEvent::PromptSuggestion { text: "yes".into() }],
            head: None,
            turn_ended: false,
        };
        assert_eq!(apply_parsed(late(), &ledger).len(), 1);
        ledger.lock().begin_turn("m2");
        assert_eq!(apply_parsed(late(), &ledger), []);
    }

    // Ends like the real CLI on a flag its `--help` does not list.
    const FAKE_CLAUDE: &str = r#"
import json, os, sys
knows = os.environ["KNOWS"] == "yes"
if "--help" in sys.argv:
    print("--prompt-suggestions [value]" if knows else "--print")
    sys.exit(0)
if "--prompt-suggestions" in sys.argv and not knows:
    sys.stderr.write("error: unknown option '--prompt-suggestions'\n")
    sys.exit(1)
for line in sys.stdin:
    message = json.loads(line)
    print(json.dumps({"type": "control_response", "response": {"subtype": "success",
        "request_id": message["request_id"], "response": {"asked": "--prompt-suggestions" in sys.argv}}}), flush=True)
"#;

    #[tokio::test]
    async fn a_cli_that_does_not_know_the_suggestion_flag_still_starts() {
        let dir = tempfile::tempdir().unwrap();
        let script = dir.path().join("fake_claude.py");
        std::fs::write(&script, FAKE_CLAUDE).unwrap();
        let options = SessionOptions {
            suggest_prompts: true,
            ..SessionOptions::default()
        };
        let start = Start::New {
            session_id: "s".into(),
        };
        for knows in [true, false] {
            let runtime = Runtime {
                reference: super::super::AccountRef::new(super::super::AgentKind::Claude, None),
                program: "python3".into(),
                launch_args: vec!["-I".into(), script.to_string_lossy().into_owned()],
                env: vec![("KNOWS".into(), if knows { "yes" } else { "no" }.into())],
            };
            let spawned = ClaudeProcess::spawn(
                Launch {
                    runtime: &runtime,
                    cwd: dir.path(),
                    start: &start,
                    options: &options,
                    extra_args: &[],
                    guard: Guard::Open,
                },
                SharedLedger::new(None),
                SinkSlot::new(Arc::new(|_| {})),
            )
            .await
            .unwrap();
            assert_eq!(spawned.initialize["asked"], knows);
            assert!(spawned.process.asked_for_suggestions());
        }
    }

    #[cfg(unix)]
    const FAKE_WITH_TASKS: &str = r#"
import json, os, sys
for line in sys.stdin:
    message = json.loads(line)
    print(os.environ["TASKS"], flush=True)
    print(json.dumps({"type": "control_response", "response": {"subtype": "success",
        "request_id": message["request_id"], "response": {}}}), flush=True)
"#;

    #[cfg(unix)]
    pub async fn fake_process(dir: &Path, stream_line: &str) -> ClaudeProcess {
        let script = dir.join("fake_with_tasks.py");
        std::fs::write(&script, FAKE_WITH_TASKS).unwrap();
        let runtime = Runtime {
            reference: super::super::AccountRef::new(super::super::AgentKind::Claude, None),
            program: "python3".into(),
            launch_args: vec!["-I".into(), script.to_string_lossy().into_owned()],
            env: vec![("TASKS".into(), stream_line.into())],
        };
        let launch = Launch {
            runtime: &runtime,
            cwd: dir,
            start: &Start::New {
                session_id: "s".into(),
            },
            options: &SessionOptions::default(),
            extra_args: &[],
            guard: Guard::Open,
        };
        ClaudeProcess::spawn(
            launch,
            SharedLedger::new(None),
            SinkSlot::new(Arc::new(|_| {})),
        )
        .await
        .unwrap()
        .process
    }

    #[tokio::test]
    async fn only_a_process_started_with_full_access_can_reach_it() {
        let dir = tempfile::tempdir().unwrap();
        let script = dir.path().join("fake_claude.py");
        std::fs::write(&script, FAKE_CLAUDE).unwrap();
        let start = Start::New {
            session_id: "s".into(),
        };
        let runtime = Runtime {
            reference: super::super::AccountRef::new(super::super::AgentKind::Claude, None),
            program: "python3".into(),
            launch_args: vec!["-I".into(), script.to_string_lossy().into_owned()],
            env: vec![("KNOWS".into(), "yes".into())],
        };
        for access in [Access::Supervised, Access::AutoEdits, Access::Full] {
            let spawned = ClaudeProcess::spawn(
                Launch {
                    runtime: &runtime,
                    cwd: dir.path(),
                    start: &start,
                    options: &SessionOptions {
                        access,
                        ..SessionOptions::default()
                    },
                    extra_args: &[],
                    guard: Guard::Open,
                },
                SharedLedger::new(None),
                SinkSlot::new(Arc::new(|_| {})),
            )
            .await
            .unwrap();
            assert_eq!(
                spawned.process.cannot_reach(Access::Full),
                access != Access::Full
            );
            assert!(!spawned.process.cannot_reach(Access::Supervised));
        }
    }
}
