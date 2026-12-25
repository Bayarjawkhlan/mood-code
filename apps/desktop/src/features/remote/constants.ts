import { msg } from '@lingui/core/macro'

// The desktop already merges stream text every 40 ms; this tick merges it further for the phone.
export const PUBLISH_INTERVAL_MS = 150
// Every 3 s the publisher also runs unprompted, so a snooze that ends is published.
export const SNOOZE_RECHECK_TICKS = 20
// Streaming moves a running thread's activity time and preview on every tick; the list needs neither that often.
export const RUNNING_SUMMARY_INTERVAL_MS = 2_000

export const PREVIEW_MAX_CHARS = 160
export const TOOL_DETAIL_MAX_BYTES = 2 * 1024
export const TOOL_OUTPUT_MAX_BYTES = 8 * 1024
export const APPROVAL_DETAIL_MAX_BYTES = 4 * 1024
export const MESSAGE_TEXT_MAX_BYTES = 64 * 1024
// Thinking is long and rarely opened on a phone; it gets its start.
export const THINKING_TEXT_MAX_BYTES = 4 * 1024
// Below the 4 MB frame limit, with room for the envelope and the cipher tag.
export const TRANSCRIPT_PAGE_MAX_BYTES = 1024 * 1024
// A desktop client's whole-thread reply, under the 4 MB frame limit with room for the envelope.
export const DESKTOP_THREAD_MAX_BYTES = 3 * 1024 * 1024
// Under the bridge's 10 s dispatch timeout, with room for the git status read beside it.
export const CATALOG_WAIT_MS = 4_000
// Without a scan by then, skills are listed as plain commands.
export const SKILLS_WAIT_MS = 3_000
export const FILE_LIST_KEPT_MS = 5_000
// Under the same 10 s timeout; an account that answers later shows its last read.
export const LIMITS_WAIT_MS = 5_000

// A board holds up to 100 open items; with these a full one stays under the 4 MB frame.
export const BOT_TEXT_MAX_BYTES = 4 * 1024
export const BOT_COMMENT_MAX_BYTES = 1024
export const BOT_COMMENTS_SHOWN = 10
export const BOT_DONE_ITEMS_SHOWN = 20
export const BOT_HOME_CHECK_MS = 1_000

// Hundreds of cards still stay well under the 4 MB frame; what is left out is counted.
export const JOB_CARDS_MAX = 1_000
export const JOB_CARDS_PER_EVENT = 200
export const JOB_CHECK_MS = 1_000
export const JOB_TEXT_MAX_BYTES = 64 * 1024
export const JOB_NOTE_MAX_BYTES = 4 * 1024
export const JOB_FINDINGS_MAX = 100
export const JOB_REPORT_MAX_BYTES = 1024 * 1024
export const JOB_LOOK_KEPT_MS = 15 * 60 * 1000
export const JOB_LOOKS_KEPT = 50
export const JOB_UNDO_KEPT_MS = 15 * 60 * 1000
export const JOB_UNDOS_KEPT = 20
// Versions of jobs that phones were given, whole. A phone is told to ask again for one that goes out of the list.
export const JOBS_SHOWN_MAX = 50
export const JOB_COMMITS_NAMED = 50
export const JOB_COMMITS_MAX = 200
export const JOBS_AWAY_NAMED = 20

export const ISSUE_COMMENTS_MAX = 30
export const ISSUE_COMMENT_MAX_BYTES = 16 * 1024

// A page comes back after this long with what it found so far, and the phone asks for the next one.
export const THREAD_SEARCH_PAGE_MS = 1_500
// Below one frame at 60 Hz, so the desktop stays smooth while thousands of threads are read.
export const THREAD_SEARCH_SLICE_MS = 8
export const MATCH_BEFORE_CHARS = 60
export const MATCH_AFTER_CHARS = 140

export const FILE_SEARCH_MATCHES_MAX = 2_000
export const FILE_SEARCH_FILES_MAX = 500
export const FILE_SEARCH_MAX_BYTES = 1024 * 1024
// Under the bridge's 60 s dispatch timeout, so what was found still arrives.
export const FILE_SEARCH_STOP_MS = 30_000
export const FILE_SEARCH_CANCEL_AGAIN_MS = 250

export const SESSION_TEXT_MAX_CHARS = 500
// Sessions a phone was shown, and the only ones it may open.
export const SESSIONS_KNOWN_MAX = 2_000
export const SESSION_REFRESH_MS = 15_000
export const SESSION_KEPT_MS = 60_000

export const LOOK_KEPT_MS = 15 * 60 * 1000
export const LOOKS_KEPT = 50

// A one-time automation further ahead than this is a wrong number, not a plan.
export const MAX_ONCE_AHEAD_MS = 5 * 365 * 24 * 60 * 60 * 1000

// Long enough for a phone that lost its connection to send a request again.
export const ANSWERS_KEPT_MS = 15 * 60 * 1000
export const ANSWERS_KEPT = 50

export const ADDRESS_REFRESH_MS = 30_000

export const MAX_PHONE_TERMINALS = 8
export const MAX_SNOOZE_MS = 365 * 24 * 60 * 60 * 1000

export const TAILSCALE_URL = 'https://tailscale.com/download'

export const DEFAULT_PORT = 47321

// Mirrors MAX_CUSTOM_ADDRESSES in src-tauri/src/remote/config.rs.
export const MAX_CUSTOM_ADDRESSES = 8

export const LISTEN_OPTIONS = [
  { id: 'all', label: msg`All networks` },
  { id: 'tailscale', label: msg`Tailscale only` },
  { id: 'localhost', label: msg`This computer only (SSH)` }
] as const

export const PEER_LABELS = { lan: 'LAN', tailscale: 'Tailscale', local: msg`This Mac`, other: msg`Internet` } as const

// After Allow the phone still has to finish the handshake and say hello; past this the dialog shows a new code.
export const ALLOWED_WAIT_MS = 15_000

// Keep a list of changes far below the 4 MB frame; the phone shows how many were left out.
export const MAX_CHANGED_FILES = 500
export const MAX_KEPT_CHANGES = 50
// With the prompt's text, under the 4 MB frame limit.
export const REWOUND_IMAGES_MAX_BYTES = 2.5 * 1024 * 1024
export const REWOUND_TEXT_MAX_BYTES = 512 * 1024
