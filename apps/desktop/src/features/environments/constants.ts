import { msg } from '@lingui/core/macro'

export const OMITTED_ITEM_ID = 'environment-omitted'

export const STATUS_LABELS = {
  connecting: msg`Connecting…`,
  connected: msg`Connected`,
  offline: msg`Offline`,
  needsUpdate: msg`Needs update`,
  revoked: msg`Access revoked`
} as const
