import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import type { ConnectionService } from '@/lib/ipc'
import { SLACK_APPS_URL } from './slack-manifest'

// The id of each field is a slot of the service in src-tauri/src/connections/mod.rs.
type KeyField = { id: string; label: MessageDescriptor; placeholder?: string }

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
    about: msg`Add jobs from Linear issues, and let bots start from a label or a mention.`,
    fields: [{ id: 'apiKey', label: msg`Personal API key` }],
    help: msg`Make a personal API key in Linear under Settings → Account → Security & access. Jobs need the Read permission. Bot triggers need Create comments too, because a bot answers in a comment. Mood Code keeps the key on this computer and gives it to no agent.`,
    keyPage: { url: 'https://linear.app/settings/account/security', label: msg`Open Linear’s settings` }
  },
  slack: {
    name: 'Slack',
    about: msg`Let people ask your bots for work by mentioning them in a channel.`,
    fields: [
      { id: 'appToken', label: msg`App-level token`, placeholder: 'xapp-…' },
      { id: 'botToken', label: msg`Bot token`, placeholder: 'xoxb-…' }
    ],
    help: msg`Mood Code keeps both tokens on this computer and gives them to no agent. When it is connected, invite the app to each channel it should listen in: type /invite @Mood Code there.`,
    keyPage: { url: SLACK_APPS_URL, label: msg`Open your Slack apps` }
  }
}

export const KEY_SERVICES = Object.keys(SERVICES) as ReadonlyArray<ConnectionService>
