import type { UpdateStatus } from './types'

// The update the activity bar shows: found and not skipped, downloading, ready, or failed after it was found.
export const pendingUpdate = (status: UpdateStatus, skippedVersion: string) => {
  switch (status.kind) {
    case 'idle':
    case 'checking':
    case 'upToDate':
      return null
    case 'available':
    case 'downloading':
    case 'ready':
    case 'installing':
    case 'error':
      return status.update === null || status.update.version === skippedVersion ? null : status.update
  }
}
