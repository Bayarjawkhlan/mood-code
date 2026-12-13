import { type ReactNode, useEffect, useState } from 'react'

import { Alert } from 'react-native'

import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import {
  CAPABILITY_NEW_THREAD,
  CAPABILITY_SERVER_SETTINGS,
  type ProviderView,
  type ServerSettingsView,
  type SettingChange
} from '@mood-code/protocol'

import { GroupCard, SectionHeader } from '@/components/grouped'
import type { IconName } from '@/components/icon'
import { errorMessage, request } from '@/connection/session'
import { i18n } from '@/locales/i18n'
import { useCapability, useConnection } from '@/stores/connection'
import { setServerSettings, useServerSettings } from '@/stores/server-settings'

import { Notice, SwitchRow } from './rows'
import { SettingsPage } from './settings-page'

type ToggleText = { label: MessageDescriptor; description: MessageDescriptor; icon?: IconName }

// Labels for the switches this app knows; a switch a newer desktop adds stays hidden until the app learns it.
const TOGGLES: Record<string, ToggleText> = {
  commitAskDefaultBranch: {
    label: msg`Ask before committing to the default branch`,
    description: msg`Offers to check out a feature branch first when you commit on main.`
  },
  commitEditFirst: {
    label: msg`Let me edit the commit message first`,
    description: msg`Commit & push opens the generated message to change before it commits.`
  },
  worktreeFromRemote: {
    label: msg`Start from the remote branch`,
    description: msg`Fetch first, then branch from the base branch’s tip on the remote. Without a remote, or offline, the local branch is used.`
  },
  worktreeDeleteWithThread: {
    label: msg`Delete a worktree when its thread is deleted`,
    description: msg`A worktree with uncommitted changes is never deleted, and its branch is always kept.`
  },
  worktreeDeleteMerged: {
    label: msg`Delete worktrees whose branch is merged`,
    description: msg`Merged into the default branch, here or on the remote. Checked at launch and every hour.`
  },
  worktreeDeleteInactive: {
    label: msg`Delete worktrees of inactive threads`,
    description: msg`After the days of inactivity set on the desktop. Checked at launch and every hour.`
  },
  prDraft: {
    label: msg`Create as draft`,
    description: msg`New pull requests open as drafts, so nobody is asked to review them yet.`
  },
  prUseTemplate: {
    label: msg`Use the repository’s template`,
    description: msg`When the repository has a pull request template, the description starts from it.`
  },
  prFillWithAgent: {
    label: msg`Write the title and description with the commit message agent`,
    description: msg`The agent reads the branch’s commits and changes. Without it, the commits give the text.`
  },
  prOpenInBrowser: {
    label: msg`Open the pull request in the browser`,
    description: msg`On the desktop, after creating it. Otherwise a notice links to it.`
  },
  keepMainUpToDate: {
    label: msg`Keep local main up to date`,
    description: msg`When the desktop fetches, the local default branch moves up to the remote’s, unless it has commits or uncommitted changes of its own.`
  },
  snoozeUntilLimitReset: {
    label: msg`Snooze until limits reset`,
    description: msg`A thread stopped by a usage limit is snoozed until the limit resets.`
  },
  autoSettle: {
    label: msg`Auto-settle inactive threads`,
    description: msg`Settles threads with no activity and no running turn, at launch and every hour.`
  },
  autoSettleKeepUnread: {
    label: msg`Keep threads with unread replies`,
    description: msg`Inactivity does not settle a thread whose last reply you have not opened.`
  },
  settleScheduleRuns: {
    label: msg`Settle finished automation runs`,
    description: msg`A finished automation run moves to Settled.`
  },
  agentsUseSimulators: {
    label: msg`Agents can use simulators`,
    description: msg`New threads get tools to boot a simulator, tap, type and take screenshots.`
  },
  resumeAfterLimit: {
    label: msg`Continue after usage limits`,
    description: msg`When a turn stops on a usage limit, the desktop sends “Continue” once the limit resets.`,
    icon: 'resume'
  },
  autoCheckUpdates: {
    label: msg`Check for updates`,
    description: msg`The desktop checks for a new Mood Code at launch and every 6 hours.`,
    icon: 'refresh'
  }
}

// Shown only while their parent switch is on, as on the desktop.
const DEPENDS_ON: Record<string, string> = { autoSettleKeepUnread: 'autoSettle' }

async function loadServerSettings() {
  const { settings } = await request({ type: 'getServerSettings' })
  setServerSettings(settings)
}

export async function changeServerSetting(change: SettingChange) {
  try {
    const { settings } = await request({ type: 'setServerSetting', change })
    setServerSettings(settings)
  } catch (error) {
    Alert.alert(i18n._(msg`Could not change the setting`), errorMessage(error))
    await loadServerSettings().catch(() => undefined)
  }
}

function withToggle(settings: ServerSettingsView, key: string, value: boolean): ServerSettingsView {
  return {
    ...settings,
    toggles: settings.toggles.map((toggle) => (toggle.key === key ? { ...toggle, value } : toggle))
  }
}

function setServerToggle(key: string, value: boolean) {
  const current = useServerSettings.getState().settings
  if (current) setServerSettings(withToggle(current, key, value))
  void changeServerSetting({ setting: 'toggle', key, value })
}

export function useServerSettingsScreen() {
  const connected = useConnection((state) => state.status.kind === 'connected')
  const supported = useCapability(CAPABILITY_SERVER_SETTINGS)
  const settings = useServerSettings((state) => state.settings)

  useEffect(() => {
    if (!connected || !supported) return
    loadServerSettings().catch((error: unknown) =>
      Alert.alert(i18n._(msg`Could not load the desktop’s settings`), errorMessage(error))
    )
  }, [connected, supported])

  return { connected, supported, settings: connected && supported ? settings : null }
}

// The accounts and models a new thread can start with, from the same list the new-thread sheet uses.
export function useModelOptions() {
  const connected = useConnection((state) => state.status.kind === 'connected')
  const supported = useCapability(CAPABILITY_NEW_THREAD)
  const [providers, setProviders] = useState<ProviderView[] | null>(null)

  useEffect(() => {
    if (!connected || !supported) return
    let current = true
    request({ type: 'newThreadOptions' })
      .then((result) => {
        if (current) setProviders(result.providers)
      })
      .catch(() => {
        if (current) setProviders([])
      })
    return () => {
      current = false
    }
  }, [connected, supported])

  return providers
}

export function ServerNotice({ connected, supported }: { connected: boolean; supported: boolean }) {
  const { t } = useLingui()
  if (!connected)
    return <Notice title={t`Not connected`} message={t`Connect to the desktop to see and change its settings.`} />
  if (!supported)
    return (
      <Notice
        title={t`Update the desktop`}
        message={t`This desktop’s Mood Code is too old to share its settings. Update it, then come back.`}
      />
    )
  return null
}

type ToggleSection = { title: MessageDescriptor; keys: readonly string[] }

export function ServerTogglesPage({ title, sections }: { title: string; sections: readonly ToggleSection[] }) {
  const { t } = useLingui()
  const { connected, supported, settings } = useServerSettingsScreen()
  const values = new Map(settings?.toggles.map((toggle) => [toggle.key, toggle.value]))

  const content = sections.flatMap((section): ReactNode[] => {
    const keys = section.keys.filter((key) => {
      const parent = DEPENDS_ON[key]
      return values.has(key) && TOGGLES[key] && (parent === undefined || values.get(parent) === true)
    })
    if (keys.length === 0) return []
    const heading = t(section.title)
    return [
      <SectionHeader key={`${heading}-header`} title={heading} />,
      <GroupCard key={heading}>
        {keys.map((key, index) => {
          const text = TOGGLES[key]
          if (!text) return null
          return (
            <SwitchRow
              key={key}
              icon={text.icon}
              label={t(text.label)}
              description={t(text.description)}
              value={values.get(key) === true}
              separator={index < keys.length - 1}
              onChange={(value) => setServerToggle(key, value)}
            />
          )
        })}
      </GroupCard>
    ]
  })

  return (
    <SettingsPage title={title}>
      <ServerNotice connected={connected} supported={supported} />
      {content}
    </SettingsPage>
  )
}
