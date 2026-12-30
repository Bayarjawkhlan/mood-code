// Matches URI_ROOT in `src-tauri/src/environments/copies.rs`.
export const REMOTE_PREVIEW_ROOT = '/@environments'

// Matches SCHEME in `src-tauri/src/workspace/preview.rs` and `frame-src` in `tauri.conf.json`.
export const PREVIEW_SCHEME = 'mood-preview'

// Scripts run, but without `allow-same-origin` the page has an opaque origin and cannot reach the app or Tauri.
export const HTML_SANDBOX = 'allow-scripts'

export const MAX_PREVIEW_CARDS = 6

export const PREVIEW_HEIGHT = 260

// HTML previews lay out at this width, then scale down to the card.
export const PAGE_WIDTH = 1200

// Matches `is_in_thread` in `src-tauri/src/workspace/preview.rs`, which adds the script that reports the height.
export const THREAD_PAGE_QUERY = 'thread=1'
