use serde::Serialize;
use serde_json::{Map, Value, json};
use tokio::sync::mpsc;

use crate::error::{AppError, AppResult};

pub const CLAUDE_TOOL: &str = "AskUserQuestion";
pub const CODEX_METHOD: &str = "item/tool/requestUserInput";

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct QuestionOption {
    pub label: String,
    pub description: String,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct QuestionPrompt {
    pub question: String,
    pub header: String,
    pub options: Vec<QuestionOption>,
    pub multi_select: bool,
}

// Builds the line that answers the request: `Some` with one answer per question, `None` to decline it.
type Reply = Box<dyn FnOnce(Option<&[String]>) -> String + Send>;

pub struct PendingQuestion {
    count: usize,
    reply: Reply,
    stdin: mpsc::UnboundedSender<String>,
}

impl std::fmt::Debug for PendingQuestion {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter
            .debug_struct("PendingQuestion")
            .field("count", &self.count)
            .finish_non_exhaustive()
    }
}

impl PendingQuestion {
    pub fn new(count: usize, reply: Reply, stdin: mpsc::UnboundedSender<String>) -> Self {
        Self {
            count,
            reply,
            stdin,
        }
    }

    pub fn check(&self, answers: &[String]) -> AppResult<()> {
        if answers.len() == self.count {
            Ok(())
        } else {
            Err(AppError::msg("Every question needs one answer"))
        }
    }

    pub fn answer(self, answers: &[String]) -> AppResult<()> {
        self.check(answers)?;
        self.stdin
            .send((self.reply)(Some(answers)))
            .map_err(|_| AppError::msg("The agent is no longer running"))
    }

    pub fn decline(self) {
        let _ = self.stdin.send((self.reply)(None));
    }
}

fn options(value: &Value) -> Vec<QuestionOption> {
    value
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|option| {
            Some(QuestionOption {
                label: option["label"].as_str()?.to_string(),
                description: option["description"]
                    .as_str()
                    .unwrap_or_default()
                    .to_string(),
            })
        })
        .collect()
}

fn prompts(questions: &Value, multi_select: impl Fn(&Value) -> bool) -> Vec<QuestionPrompt> {
    questions
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|question| {
            Some(QuestionPrompt {
                question: question["question"].as_str()?.to_string(),
                header: question["header"].as_str().unwrap_or_default().to_string(),
                options: options(&question["options"]),
                multi_select: multi_select(question),
            })
        })
        .collect()
}

pub fn claude_questions(input: &Value) -> Vec<QuestionPrompt> {
    prompts(&input["questions"], |question| {
        question["multiSelect"] == true
    })
}

// The CLI reads the answers by question text from `updatedInput.answers`; it keeps the rest of the input as it was.
pub fn claude_answered_input(
    input: &Value,
    questions: &[QuestionPrompt],
    answers: &[String],
) -> Value {
    let answered: Map<String, Value> = questions
        .iter()
        .zip(answers)
        .map(|(prompt, answer)| (prompt.question.clone(), Value::String(answer.clone())))
        .collect();
    let mut updated = input.clone();
    if let Some(object) = updated.as_object_mut() {
        object.insert("answers".into(), Value::Object(answered));
    }
    updated
}

pub fn codex_questions(params: &Value) -> Vec<QuestionPrompt> {
    prompts(&params["questions"], |_| false)
}

// Answers are keyed by question id; an empty map declines.
pub fn codex_answers(params: &Value, answers: Option<&[String]>) -> Value {
    let ids = params["questions"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|question| question["question"].is_string())
        .map(|question| question["id"].as_str().unwrap_or_default().to_string());
    let answered: Map<String, Value> = ids
        .zip(answers.unwrap_or_default())
        .map(|(id, answer)| (id, json!({ "answers": [answer] })))
        .collect();
    json!({ "answers": answered })
}

#[cfg(test)]
mod tests {
    use super::*;

    // Captured from claude 2.1.339 with `--permission-mode default --permission-prompt-tool stdio`.
    const CLAUDE_REQUEST: &str = r#"{"subtype":"can_use_tool","tool_name":"AskUserQuestion","display_name":"AskUserQuestion","input":{"questions":[{"question":"Which color do you want?","header":"Color","options":[{"label":"Red","description":"Red"},{"label":"Blue","description":"Blue"}],"multiSelect":false},{"question":"Which toppings do you want?","header":"Toppings","options":[{"label":"Cheese","description":"Cheese topping"},{"label":"Ham","description":"Ham topping"},{"label":"Olives","description":"Olives topping"}],"multiSelect":true}]},"tool_use_id":"toolu_01YTwH4UH8iZT9S7V3ikjZwq","requires_user_interaction":true}"#;

    #[test]
    fn parses_a_real_claude_question_and_builds_the_answer_it_accepted() {
        let request: Value = serde_json::from_str(CLAUDE_REQUEST).unwrap();
        let questions = claude_questions(&request["input"]);
        assert_eq!(questions.len(), 2);
        assert_eq!(questions[0].header, "Color");
        assert!(!questions[0].multi_select);
        assert!(questions[1].multi_select);
        assert_eq!(
            questions[1].options[2],
            QuestionOption {
                label: "Olives".into(),
                description: "Olives topping".into()
            }
        );
        let updated = claude_answered_input(
            &request["input"],
            &questions,
            &["Blue".into(), "Cheese, Olives".into()],
        );
        // claude 2.1.339 answered "Your questions have been answered: …" to exactly this `updatedInput`.
        assert_eq!(updated["questions"], request["input"]["questions"]);
        assert_eq!(
            updated["answers"],
            json!({ "Which color do you want?": "Blue", "Which toppings do you want?": "Cheese, Olives" })
        );
    }

    #[test]
    fn skips_questions_without_text() {
        let input =
            json!({ "questions": [{ "header": "x" }, { "question": "Why?", "options": null }] });
        let questions = claude_questions(&input);
        assert_eq!(questions.len(), 1);
        assert_eq!(questions[0].question, "Why?");
        assert!(questions[0].options.is_empty());
        assert!(claude_questions(&json!({})).is_empty());
    }

    #[test]
    fn codex_answers_are_keyed_by_question_id() {
        // Shape from `codex app-server generate-json-schema` (codex-cli 0.172.0, ToolRequestUserInputParams).
        let params = json!({
            "threadId": "t", "turnId": "u", "itemId": "i", "isBlocking": true,
            "questions": [
                { "id": "q1", "header": "Plan", "question": "Which plan?", "options": [{ "label": "A", "description": "First" }] },
                { "id": "q2", "header": "Name", "question": "What name?", "options": null, "isOther": true }
            ]
        });
        let questions = codex_questions(&params);
        assert_eq!(questions.len(), 2);
        assert_eq!(questions[0].options[0].label, "A");
        assert!(questions[1].options.is_empty());
        assert_eq!(
            codex_answers(&params, Some(&["A".into(), "mood".into()])),
            json!({ "answers": { "q1": { "answers": ["A"] }, "q2": { "answers": ["mood"] } } })
        );
        assert_eq!(codex_answers(&params, None), json!({ "answers": {} }));
    }

    #[test]
    fn an_answer_needs_one_entry_per_question() {
        let (stdin, mut lines) = mpsc::unbounded_channel();
        let reply: Reply = Box::new(|answers| format!("{answers:?}"));
        let pending = PendingQuestion::new(2, reply, stdin.clone());
        assert!(pending.answer(&["only one".into()]).is_err());
        assert!(lines.try_recv().is_err());
        let reply: Reply = Box::new(|answers| format!("{answers:?}"));
        PendingQuestion::new(1, reply, stdin).decline();
        assert_eq!(lines.try_recv().unwrap(), "None");
    }
}
