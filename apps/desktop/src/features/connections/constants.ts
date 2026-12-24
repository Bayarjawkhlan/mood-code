import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import type { ConnectionService } from '@/lib/ipc'

// The id of each field is a slot of the service in src-tauri/src/connections/mod.rs.
type KeyField = { id: string; label: MessageDescriptor }

type ServiceInfo = {
  name: string
  about: MessageDescriptor
  fields: ReadonlyArray<KeyField>
  help: MessageDescriptor
  keyPage: { url: string; label: MessageDescriptor }
}

export const SERVICES: Record<ConnectionService, ServiceInfo> = {
  linear: {
    name: 'Linear',
    about: msg`Add jobs from Linear issues.`,
    fields: [{ id: 'apiKey', label: msg`Personal API key` }],
    help: msg`Make a personal API key in Linear under Settings → Account → Security & access. Jobs need the Read permission. Bot triggers will need Create comments too. Mood Code keeps the key on this computer and gives it to no agent.`,
    keyPage: { url: 'https://linear.app/settings/account/security', label: msg`Open Linear’s settings` }
  }
}

export const KEY_SERVICES = Object.keys(SERVICES) as ReadonlyArray<ConnectionService>
