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
// Below the 4 MB frame limit, with room for the envelope and the cipher tag.
export const TRANSCRIPT_PAGE_MAX_BYTES = 1024 * 1024

export const ADDRESS_REFRESH_MS = 30_000

export const TAILSCALE_URL = 'https://tailscale.com/download'
