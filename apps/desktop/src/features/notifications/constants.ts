import { msg } from '@lingui/core/macro'

// Ids match SOUNDS in src-tauri/src/app/notifications.rs, which bundles the files scripts/sounds/generate.ts writes.
export const NOTIFICATION_SOUNDS = [
  { id: 'off', label: msg`None` },
  { id: 'chime', label: msg`Chime` },
  { id: 'ding', label: msg`Ding` },
  { id: 'pop', label: msg`Pop` },
  { id: 'marimba', label: msg`Marimba` },
  { id: 'pulse', label: msg`Pulse` },
  { id: 'glass', label: msg`Glass` },
  { id: 'soft', label: msg`Soft` }
] as const

export const MAX_SOUND_VOLUME = 100
