// What thread_read returns per message and how many; the whole transcript stays in the thread.
export const MAX_READ_CHARS = 8000
export const DEFAULT_READ_MESSAGES = 4
export const MAX_READ_MESSAGES = 20
export const MAX_PROMPT_CHARS = 100_000
export const MAX_TITLE_CHARS = 80
export const MAX_WAIT_SECONDS = 1800
export const DEFAULT_WAIT_SECONDS = 600
// Mirrors ANSWER_SECS in src-tauri/src/orchestration/tools.rs, which gives up 30 seconds later.
export const ANSWER_WAIT_MS = 600_000
export const AUTO_CLOSE_MS = 120_000
// A turn that failed on a usage limit may continue on another account a moment later.
export const FAILURE_GRACE_MS = 5000
export const MAX_STATE_DETAIL_CHARS = 300
export const MAX_OPTIONS = 8
// Mirrors CREATE_SECS in src-tauri/src/orchestration/tools.rs.
export const CREATE_TIMEOUT_MS = 300_000
export const MAX_PROJECT_THREADS = 50

// Questions to other projects: how many one prompt of the user may lead to, and how long one may take.
export const MAX_QUESTIONS = 10
export const QUESTION_MINUTES = 10

export const BLOCKED_DELAY_MS = 1000
