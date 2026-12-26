use tauri::{AppHandle, State};

use super::events::Automations;
use super::rules::{RuleKind, StandingRule, offered};
use crate::agents::ApprovalDecision;
use crate::agents::approval::Answerer;
use crate::agents::host::SessionHost;
use crate::error::{AppError, AppResult};

// The rules one waiting request could become. Empty when the session is neither a run nor a bot's chat, when the bot
// works for someone other than the owner, or when the request was not fully checked.
#[tauri::command]
pub async fn automation_rule_offers(
    host: State<'_, SessionHost>,
    session_id: String,
    request_id: String,
) -> AppResult<Vec<RuleKind>> {
    if host.automation_of(&session_id)?.is_none() || !host.is_own_turn(&session_id)? {
        return Ok(Vec::new());
    }
    Ok(host
        .approval_facts(&session_id, &request_id)?
        .map(|facts| offered(&facts))
        .unwrap_or_default())
}

// The page names one of the offers; a rule the app did not offer for this very request is refused.
#[tauri::command]
pub async fn automation_allow_always(
    app: AppHandle,
    host: State<'_, SessionHost>,
    automations: State<'_, Automations>,
    session_id: String,
    request_id: String,
    rule: RuleKind,
) -> AppResult<()> {
    let automation = host
        .automation_of(&session_id)?
        .ok_or_else(|| AppError::msg("This thread is not a run of an automation"))?;
    if !host.is_own_turn(&session_id)? {
        return Err(AppError::msg(
            "The bot works for someone else here, so this cannot always be allowed",
        ));
    }
    let is_offered = host
        .approval_facts(&session_id, &request_id)?
        .is_some_and(|facts| offered(&facts).contains(&rule));
    if !is_offered {
        return Err(AppError::msg("This request cannot always be allowed"));
    }
    host.answer_approval(
        &session_id,
        &request_id,
        ApprovalDecision::Once,
        None,
        Answerer::Window,
    )?;
    let now = chrono::Utc::now().timestamp_millis();
    let rules = automations.change_rules(&app, &automation, |file| {
        file.add_rule(&automation, rule, now);
    })?;
    host.set_standing(&automation, &rules)
}

// For an automation that moves to another place, agent or access. Its open runs still work the old way, so they get no
// rules and offer none from here on.
#[tauri::command]
pub async fn automation_rules_clear(
    app: AppHandle,
    host: State<'_, SessionHost>,
    automations: State<'_, Automations>,
    schedule_id: String,
) -> AppResult<()> {
    host.leave_automation(&schedule_id)?;
    automations.change_rules(&app, &schedule_id, |file| {
        file.rules.remove(&schedule_id);
    })?;
    Ok(())
}

#[tauri::command]
pub async fn automation_rule_remove(
    app: AppHandle,
    host: State<'_, SessionHost>,
    automations: State<'_, Automations>,
    schedule_id: String,
    rule_id: String,
) -> AppResult<Vec<StandingRule>> {
    let rules = automations.change_rules(&app, &schedule_id, |file| {
        if let Some(rules) = file.rules.get_mut(&schedule_id) {
            rules.retain(|rule| rule.id != rule_id);
        }
    })?;
    host.set_standing(&schedule_id, &rules)?;
    Ok(rules)
}
