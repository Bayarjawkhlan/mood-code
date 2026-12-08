import { msg } from '@lingui/core/macro'

export const OMITTED_ITEM_ID = 'environment-omitted'

export const NOT_ON_REMOTE = msg`Not available on remote environments yet`

export const STATUS_LABELS = {
  connecting: msg`Connecting…`,
  connected: msg`Connected`,
  offline: msg`Offline`,
  needsUpdate: msg`Needs update`,
  updating: msg`Updating…`,
  revoked: msg`Access revoked`
} as const

// What a local folder listing hides too (src-tauri workspace/fs.rs `is_hidden`).
export const HIDDEN_NAMES = new Set(['.git', '.DS_Store', 'Thumbs.db'])
