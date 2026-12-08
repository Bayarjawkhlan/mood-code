export const HOVER_DELAY_MS = 300

// Long enough that typing a word sends one change, short enough that errors follow the typing.
export const SYNC_DELAY_MS = 250

// tsserver loads the whole project on the first request, which takes seconds on a large one.
export const REQUEST_TIMEOUT_MS = 20_000
