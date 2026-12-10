use std::cmp::Ordering;

use serde::{Deserialize, Serialize};

use crate::agents::provider::provider;
use crate::agents::{Access, AgentKind};
use crate::providers::usage::{UsageWindow, WindowKind};

// What the agent sees of a sub-thread's reply in the posted message; the whole reply stays in the sub-thread.
pub const MAX_RESULT_CHARS: usize = 16_000;

// Words in a prompt that name a provider. Matched as whole words, so "pi" or "google" are left out on purpose.
const PROVIDER_WORDS: &[(AgentKind, &[&str])] = &[
    (
        AgentKind::Claude,
        &["claude", "anthropic", "opus", "sonnet", "haiku"],
    ),
    (AgentKind::Codex, &["codex", "gpt", "openai", "chatgpt"]),
    (AgentKind::OpenCode, &["opencode"]),
    (AgentKind::Gemini, &["gemini"]),
    (AgentKind::Muse, &["muse"]),
    (AgentKind::Cursor, &["cursor"]),
    (AgentKind::Qwen, &["qwen"]),
    (AgentKind::Minimax, &["minimax"]),
    (AgentKind::Grok, &["grok"]),
    (AgentKind::Kiro, &["kiro"]),
    (AgentKind::Kimi, &["kimi"]),
    (AgentKind::Cline, &["cline"]),
    (AgentKind::Ollama, &["ollama"]),
];

#[derive(Deserialize, Serialize, Clone, Copy, Debug, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub enum Workspace {
    #[default]
    Own,
    Shared,
}

#[derive(Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Limits {
    pub max_running: u32,
    pub max_depth: u32,
    pub other_providers: bool,
}

#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct AccountUsage {
    pub instance_id: String,
    pub kind: AgentKind,
    pub windows: Vec<UsageWindow>,
}

#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct PlanRequest {
    pub parent_instance_id: String,
    pub parent_kind: AgentKind,
    pub parent_access: Access,
    // 0 for a thread the user started.
    pub parent_depth: u32,
    pub running: u32,
    pub limits: Limits,
    pub workspace: Workspace,
    // The agent's provider or model hint, as it typed it.
    pub hint: Option<String>,
    pub latest_prompt: String,
    // Enabled accounts only; the app leaves out disabled and signed-out ones.
    pub accounts: Vec<AccountUsage>,
    // Unix milliseconds.
    pub now: i64,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum ProviderReason {
    Parent,
    NamedInPrompt { word: String },
    OtherProvidersAllowed,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum AccountReason {
    OnlyAccount,
    // Percent left in each window; None when the account's usage is not known.
    MostRoom {
        five_hour_left: Option<u8>,
        weekly_left: Option<u8>,
    },
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PickReason {
    pub provider: ProviderReason,
    pub account: AccountReason,
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Plan {
    Start {
        instance_id: String,
        kind: AgentKind,
        reason: PickReason,
        access: Access,
        depth: u32,
        // Over the per-parent cap: the sub-thread is made now and starts when a running one ends.
        queued: bool,
    },
    Refused {
        reason: String,
    },
}

fn words(text: &str) -> impl Iterator<Item = String> + '_ {
    text.split(|char: char| !char.is_alphanumeric())
        .filter(|word| !word.is_empty())
        .map(str::to_lowercase)
}

// The first word naming `kind` in the prompt. A heuristic: "don't use gpt" names gpt too.
pub fn named_in(prompt: &str, kind: AgentKind) -> Option<String> {
    let (_, aliases) = PROVIDER_WORDS.iter().find(|(entry, _)| *entry == kind)?;
    words(prompt).find(|word| aliases.contains(&word.as_str()))
}

// A hint names a provider by any of its words, its id, or a model id that starts with one ("gpt-5.5").
pub fn provider_of_hint(hint: &str) -> Option<AgentKind> {
    let hint = hint.trim().to_lowercase();
    if let Some(kind) = AgentKind::ALL
        .iter()
        .find(|kind| kind.id() == hint || provider(**kind).label().to_lowercase() == hint)
    {
        return Some(*kind);
    }
    let first = words(&hint).next()?;
    PROVIDER_WORDS
        .iter()
        .find(|(_, aliases)| aliases.contains(&first.as_str()))
        .map(|(kind, _)| *kind)
}

pub fn inherit_access(parent: Access, workspace: Workspace) -> Access {
    match (workspace, parent) {
        (Workspace::Own, access) | (Workspace::Shared, access @ Access::Full) => access,
        (Workspace::Shared, _) => Access::Supervised,
    }
}

fn is_out(windows: &[UsageWindow], now: i64) -> bool {
    windows.iter().any(|window| {
        window.used_fraction >= 1.0 && window.resets_at.is_none_or(|resets| resets > now)
    })
}

fn room(windows: &[UsageWindow], kind: &WindowKind, now: i64) -> Option<f64> {
    let window = windows.iter().find(|window| &window.kind == kind)?;
    // A window whose reset already passed is empty again, even if the last read said otherwise.
    if window.resets_at.is_some_and(|resets| resets <= now) {
        return Some(1.0);
    }
    Some((1.0 - window.used_fraction).clamp(0.0, 1.0))
}

fn percent(room: Option<f64>) -> Option<u8> {
    room.map(|room| (room * 100.0).round() as u8)
}

struct Candidate<'a> {
    account: &'a AccountUsage,
    five_hour: Option<f64>,
    weekly: Option<f64>,
}

// Unknown usage ranks as full room, so a fresh account is not passed over; the parent's own account wins exact ties.
fn by_room(a: &Candidate, b: &Candidate, parent: &str) -> Ordering {
    let five = |c: &Candidate| c.five_hour.unwrap_or(1.0);
    let weekly = |c: &Candidate| c.weekly.unwrap_or(1.0);
    five(b)
        .total_cmp(&five(a))
        .then_with(|| weekly(b).total_cmp(&weekly(a)))
        .then_with(|| (b.account.instance_id == parent).cmp(&(a.account.instance_id == parent)))
}

pub fn pick_account<'a>(
    accounts: &'a [AccountUsage],
    kind: AgentKind,
    parent_instance_id: &str,
    now: i64,
) -> Result<(&'a AccountUsage, AccountReason), String> {
    let label = provider(kind).label();
    let of_kind: Vec<&AccountUsage> = accounts
        .iter()
        .filter(|account| account.kind == kind)
        .collect();
    if of_kind.is_empty() {
        return Err(format!(
            "No enabled {label} account is set up in Mood Code, so the sub-thread cannot run on {label}."
        ));
    }
    let mut candidates: Vec<Candidate> = of_kind
        .iter()
        .filter(|account| !is_out(&account.windows, now))
        .map(|account| Candidate {
            account,
            five_hour: room(&account.windows, &WindowKind::FiveHour, now),
            weekly: room(&account.windows, &WindowKind::Weekly, now),
        })
        .collect();
    if candidates.is_empty() {
        return Err(format!(
            "Every {label} account is at its usage limit right now. Do the work in this thread, or try again after a limit resets."
        ));
    }
    candidates.sort_by(|a, b| by_room(a, b, parent_instance_id));
    let best = &candidates[0];
    let reason = if of_kind.len() == 1 {
        AccountReason::OnlyAccount
    } else {
        AccountReason::MostRoom {
            five_hour_left: percent(best.five_hour),
            weekly_left: percent(best.weekly),
        }
    };
    Ok((best.account, reason))
}

fn provider_choice(request: &PlanRequest) -> Result<(AgentKind, ProviderReason), String> {
    let parent = request.parent_kind;
    let Some(hint) = request
        .hint
        .as_deref()
        .filter(|hint| !hint.trim().is_empty())
    else {
        return Ok((parent, ProviderReason::Parent));
    };
    let Some(kind) = provider_of_hint(hint) else {
        let label = provider(parent).label();
        return Err(format!(
            "Unknown provider or model \"{hint}\". Leave provider out to run the sub-thread on {label}, like this thread."
        ));
    };
    if kind == parent {
        return Ok((parent, ProviderReason::Parent));
    }
    if let Some(word) = named_in(&request.latest_prompt, kind) {
        return Ok((kind, ProviderReason::NamedInPrompt { word }));
    }
    if request.limits.other_providers {
        return Ok((kind, ProviderReason::OtherProvidersAllowed));
    }
    let (parent_label, label) = (provider(parent).label(), provider(kind).label());
    Err(format!(
        "This thread runs on {parent_label}. A sub-thread may run on {label} only when the user's latest prompt names it, or when Settings → Threads allows other providers. Leave provider out to use {parent_label}."
    ))
}

pub fn plan(request: &PlanRequest) -> Plan {
    let max_depth = request.limits.max_depth;
    if request.parent_depth >= max_depth {
        return Plan::Refused {
            reason: format!(
                "Sub-threads can be nested {max_depth} levels deep and this thread is already at level {}, so it cannot start more. Do this work here instead.",
                request.parent_depth
            ),
        };
    }
    let (kind, provider_reason) = match provider_choice(request) {
        Ok(choice) => choice,
        Err(reason) => return Plan::Refused { reason },
    };
    let (account, account_reason) = match pick_account(
        &request.accounts,
        kind,
        &request.parent_instance_id,
        request.now,
    ) {
        Ok(picked) => picked,
        Err(reason) => return Plan::Refused { reason },
    };
    Plan::Start {
        instance_id: account.instance_id.clone(),
        kind,
        reason: PickReason {
            provider: provider_reason,
            account: account_reason,
        },
        access: inherit_access(request.parent_access, request.workspace),
        depth: request.parent_depth + 1,
        queued: request.running >= request.limits.max_running,
    }
}

#[derive(Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum TurnOutcome {
    Done,
    Failed,
    Stopped,
}

#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ResultRequest {
    pub thread_id: String,
    pub title: String,
    pub outcome: TurnOutcome,
    pub reply: Option<String>,
    pub parent_running: bool,
    pub wake: bool,
}

#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Wake {
    Now,
    // The parent is mid-turn: the result goes to it once that turn ends, unless thread_wait or thread_read took it.
    AfterTurn,
    Off,
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ResultPost {
    pub text: String,
    pub wake: Wake,
}

fn clipped(reply: &str) -> String {
    let reply = reply.trim();
    if reply.chars().count() <= MAX_RESULT_CHARS {
        return reply.to_string();
    }
    let kept: String = reply.chars().take(MAX_RESULT_CHARS).collect();
    format!("{kept}\n\n[Cut at {MAX_RESULT_CHARS} characters; thread_read shows the whole reply.]")
}

pub fn result_post(request: &ResultRequest) -> ResultPost {
    let ResultRequest {
        thread_id, title, ..
    } = request;
    let head = match request.outcome {
        TurnOutcome::Done => format!("Sub-thread \"{title}\" ({thread_id}) finished its turn."),
        TurnOutcome::Failed => format!("Sub-thread \"{title}\" ({thread_id}) failed."),
        TurnOutcome::Stopped => format!("Sub-thread \"{title}\" ({thread_id}) was stopped."),
    };
    let reply = request
        .reply
        .as_deref()
        .filter(|reply| !reply.trim().is_empty());
    let text = match reply {
        Some(reply) => format!("{head} Its final reply:\n\n{}", clipped(reply)),
        None => format!("{head} It gave no reply."),
    };
    let wake = if !request.wake {
        Wake::Off
    } else if request.parent_running {
        Wake::AfterTurn
    } else {
        Wake::Now
    };
    ResultPost { text, wake }
}

#[cfg(test)]
mod tests {
    use super::*;

    const NOW: i64 = 1_000_000;

    fn window(kind: WindowKind, used: f64) -> UsageWindow {
        UsageWindow {
            kind,
            used_fraction: used,
            resets_at: Some(NOW + 60_000),
        }
    }

    fn account(id: &str, kind: AgentKind, five: Option<f64>, weekly: Option<f64>) -> AccountUsage {
        let mut windows = Vec::new();
        if let Some(used) = five {
            windows.push(window(WindowKind::FiveHour, used));
        }
        if let Some(used) = weekly {
            windows.push(window(WindowKind::Weekly, used));
        }
        AccountUsage {
            instance_id: id.into(),
            kind,
            windows,
        }
    }

    fn request(prompt: &str, hint: Option<&str>) -> PlanRequest {
        PlanRequest {
            parent_instance_id: "claude:work".into(),
            parent_kind: AgentKind::Claude,
            parent_access: Access::AutoEdits,
            parent_depth: 0,
            running: 0,
            limits: Limits {
                max_running: 6,
                max_depth: 2,
                other_providers: false,
            },
            workspace: Workspace::Own,
            hint: hint.map(str::to_string),
            latest_prompt: prompt.into(),
            accounts: vec![
                account("claude:work", AgentKind::Claude, Some(0.7), Some(0.2)),
                account("claude:personal", AgentKind::Claude, Some(0.1), Some(0.5)),
                account("codex:default", AgentKind::Codex, Some(0.0), None),
            ],
            now: NOW,
        }
    }

    fn started(plan: Plan) -> (String, AgentKind, PickReason, Access, u32, bool) {
        match plan {
            Plan::Start {
                instance_id,
                kind,
                reason,
                access,
                depth,
                queued,
            } => (instance_id, kind, reason, access, depth, queued),
            Plan::Refused { reason } => panic!("refused: {reason}"),
        }
    }

    fn refused(plan: Plan) -> String {
        match plan {
            Plan::Refused { reason } => reason,
            Plan::Start { .. } => panic!("expected a refusal"),
        }
    }

    #[test]
    fn picks_the_parent_providers_account_with_the_most_five_hour_room() {
        let (id, kind, reason, ..) = started(plan(&request("split this up", None)));
        assert_eq!((id.as_str(), kind), ("claude:personal", AgentKind::Claude));
        assert_eq!(reason.provider, ProviderReason::Parent);
        assert_eq!(
            reason.account,
            AccountReason::MostRoom {
                five_hour_left: Some(90),
                weekly_left: Some(50)
            }
        );
    }

    #[test]
    fn weekly_room_breaks_a_five_hour_tie_and_the_parent_wins_a_full_tie() {
        let accounts = vec![
            account("claude:work", AgentKind::Claude, Some(0.3), Some(0.6)),
            account("claude:personal", AgentKind::Claude, Some(0.3), Some(0.1)),
        ];
        let (picked, _) = pick_account(&accounts, AgentKind::Claude, "claude:work", NOW).unwrap();
        assert_eq!(picked.instance_id, "claude:personal");
        let even = vec![
            account("claude:personal", AgentKind::Claude, Some(0.3), Some(0.1)),
            account("claude:work", AgentKind::Claude, Some(0.3), Some(0.1)),
        ];
        let (picked, _) = pick_account(&even, AgentKind::Claude, "claude:work", NOW).unwrap();
        assert_eq!(picked.instance_id, "claude:work");
    }

    #[test]
    fn an_account_at_its_limit_is_skipped_and_a_passed_reset_counts_as_room() {
        let mut out = account("claude:personal", AgentKind::Claude, Some(1.0), Some(0.1));
        let accounts = vec![
            account("claude:work", AgentKind::Claude, Some(0.9), Some(0.9)),
            out.clone(),
        ];
        let (picked, _) = pick_account(&accounts, AgentKind::Claude, "claude:work", NOW).unwrap();
        assert_eq!(picked.instance_id, "claude:work");
        out.windows[0].resets_at = Some(NOW - 1);
        let accounts = vec![
            account("claude:work", AgentKind::Claude, Some(0.9), Some(0.9)),
            out,
        ];
        let (picked, reason) =
            pick_account(&accounts, AgentKind::Claude, "claude:work", NOW).unwrap();
        assert_eq!(picked.instance_id, "claude:personal");
        assert_eq!(
            reason,
            AccountReason::MostRoom {
                five_hour_left: Some(100),
                weekly_left: Some(90)
            }
        );
        let all_out = vec![account("claude:work", AgentKind::Claude, Some(1.0), None)];
        let error = pick_account(&all_out, AgentKind::Claude, "claude:work", NOW).unwrap_err();
        assert!(error.contains("usage limit"), "{error}");
    }

    #[test]
    fn a_single_account_says_so_and_a_missing_one_refuses() {
        let (_, _, reason, ..) = started(plan(&PlanRequest {
            accounts: vec![account("claude:work", AgentKind::Claude, None, None)],
            ..request("go", None)
        }));
        assert_eq!(reason.account, AccountReason::OnlyAccount);
        let reason = refused(plan(&PlanRequest {
            accounts: vec![],
            ..request("go", None)
        }));
        assert!(reason.contains("No enabled Claude account"), "{reason}");
    }

    #[test]
    fn another_provider_needs_the_latest_prompt_to_name_it() {
        let reason = refused(plan(&request("split this up", Some("codex"))));
        assert!(reason.contains("only when the user's latest prompt names it"));
        let (id, kind, reason, ..) = started(plan(&request(
            "Use GPT for the tests, please",
            Some("gpt-5.5"),
        )));
        assert_eq!((id.as_str(), kind), ("codex:default", AgentKind::Codex));
        assert_eq!(
            reason.provider,
            ProviderReason::NamedInPrompt { word: "gpt".into() }
        );
        assert_eq!(reason.account, AccountReason::OnlyAccount);
        // A known weakness of the heuristic: a negation still names the provider.
        assert_eq!(
            named_in("don't use gpt here", AgentKind::Codex).as_deref(),
            Some("gpt")
        );
        assert_eq!(named_in("a gptx library", AgentKind::Codex), None);
        assert_eq!(named_in("pi is 3.14", AgentKind::Pi), None);
    }

    #[test]
    fn the_settings_switch_allows_other_providers_always() {
        let mut allowed = request("split this up", Some("Codex"));
        allowed.limits.other_providers = true;
        let (_, kind, reason, ..) = started(plan(&allowed));
        assert_eq!(kind, AgentKind::Codex);
        assert_eq!(reason.provider, ProviderReason::OtherProvidersAllowed);
    }

    #[test]
    fn hints_name_providers_by_id_label_word_or_model() {
        assert_eq!(provider_of_hint("claude"), Some(AgentKind::Claude));
        assert_eq!(provider_of_hint("OpenCode"), Some(AgentKind::OpenCode));
        assert_eq!(provider_of_hint("claude-opus-5-5"), Some(AgentKind::Claude));
        assert_eq!(provider_of_hint("sonnet"), Some(AgentKind::Claude));
        assert_eq!(provider_of_hint("gpt-5.5-codex"), Some(AgentKind::Codex));
        assert_eq!(provider_of_hint("llama"), None);
        let reason = refused(plan(&request("go", Some("llama"))));
        assert!(reason.contains("Unknown provider"), "{reason}");
        let (_, kind, reason, ..) = started(plan(&request("go", Some("opus"))));
        assert_eq!(kind, AgentKind::Claude);
        assert_eq!(reason.provider, ProviderReason::Parent);
    }

    #[test]
    fn over_the_cap_queues_instead_of_refusing() {
        let mut busy = request("go", None);
        busy.running = 5;
        assert!(!started(plan(&busy)).5);
        busy.running = 6;
        assert!(started(plan(&busy)).5);
        busy.running = 9;
        assert!(started(plan(&busy)).5);
    }

    #[test]
    fn sub_threads_nest_to_the_depth_limit_and_no_further() {
        let mut nested = request("go", None);
        nested.parent_depth = 1;
        assert_eq!(started(plan(&nested)).4, 2);
        nested.parent_depth = 2;
        let reason = refused(plan(&nested));
        assert!(reason.contains("nested 2 levels deep"), "{reason}");
        nested.limits.max_depth = 4;
        assert_eq!(started(plan(&nested)).4, 3);
    }

    #[test]
    fn access_is_inherited_and_shared_is_read_only_below_full() {
        for access in [
            Access::Supervised,
            Access::AutoEdits,
            Access::Auto,
            Access::Full,
        ] {
            assert_eq!(inherit_access(access, Workspace::Own), access);
        }
        assert_eq!(
            inherit_access(Access::Auto, Workspace::Shared),
            Access::Supervised
        );
        assert_eq!(
            inherit_access(Access::AutoEdits, Workspace::Shared),
            Access::Supervised
        );
        assert_eq!(
            inherit_access(Access::Full, Workspace::Shared),
            Access::Full
        );
        let mut shared = request("go", None);
        shared.workspace = Workspace::Shared;
        assert_eq!(started(plan(&shared)).3, Access::Supervised);
    }

    fn result(outcome: TurnOutcome, reply: Option<&str>, running: bool, wake: bool) -> ResultPost {
        result_post(&ResultRequest {
            thread_id: "t-2".into(),
            title: "Write tests".into(),
            outcome,
            reply: reply.map(str::to_string),
            parent_running: running,
            wake,
        })
    }

    #[test]
    fn a_result_is_posted_with_the_final_reply_and_wakes_an_idle_parent() {
        let post = result(TurnOutcome::Done, Some("All 12 tests pass.\n"), false, true);
        assert_eq!(
            post.text,
            "Sub-thread \"Write tests\" (t-2) finished its turn. Its final reply:\n\nAll 12 tests pass."
        );
        assert_eq!(post.wake, Wake::Now);
        assert_eq!(
            result(TurnOutcome::Done, Some("x"), true, true).wake,
            Wake::AfterTurn
        );
        assert_eq!(
            result(TurnOutcome::Done, Some("x"), false, false).wake,
            Wake::Off
        );
        let failed = result(TurnOutcome::Failed, Some("  "), false, true);
        assert_eq!(
            failed.text,
            "Sub-thread \"Write tests\" (t-2) failed. It gave no reply."
        );
        assert!(
            result(TurnOutcome::Stopped, None, false, true)
                .text
                .contains("was stopped")
        );
    }

    #[test]
    fn a_long_reply_is_cut_with_a_pointer_to_thread_read() {
        let long = "é".repeat(MAX_RESULT_CHARS + 10);
        let post = result(TurnOutcome::Done, Some(&long), false, true);
        assert!(post.text.ends_with("thread_read shows the whole reply.]"));
        assert_eq!(post.text.matches('é').count(), MAX_RESULT_CHARS);
    }
}
