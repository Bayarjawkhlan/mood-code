import { useEffect, useState } from 'react'

import { Alert } from 'react-native'

import { msg, plural } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import {
  CAPABILITY_NEW_THREAD,
  CAPABILITY_SERVER_SETTINGS,
  type ProviderView,
  type ServerSettingsView,
  type SettingChange
} from '@mood-code/protocol'
import { RequestError } from '@mood-code/protocol/client'

import { errorMessage, request } from '@/connection/session'
import { confirmIdentity } from '@/features/security/confirm-identity'
import { askFirst } from '@/lib/ask-first'
import { i18n } from '@/locales/i18n'
import { useCapability, useConnection } from '@/stores/connection'
import { setServerSettings, useServerSettings } from '@/stores/server-settings'

import { riskOf, withChange } from './changes'
import { Notice } from './rows'

async function loadServerSettings() {
  const { settings } = await request({ type: 'getServerSettings' })
  setServerSettings(settings)
}

export async function changeServerSetting(change: SettingChange) {
  try {
    const { settings } = await request({ type: 'setServerSetting', change })
    setServerSettings(settings)
    return true
  } catch (error) {
    const isStale = 'seen' in change && error instanceof RequestError && error.code === 'invalidState'
    await loadServerSettings().catch(() => undefined)
    if (isStale)
      Alert.alert(
        i18n._(msg`This list changed on the computer`),
        i18n._(msg`Here is how it is now. Look at it, then make your change again.`)
      )
    else Alert.alert(i18n._(msg`Could not change the setting`), errorMessage(error))
    return false
  }
}

const asked = (title: string, message: string, yes: string) => askFirst({ title, message, yes, destructive: true })

async function mayChange(settings: ServerSettingsView, change: SettingChange) {
  const staying = i18n._(
    msg`Their branches stay. A worktree with uncommitted changes, unpushed commits, a running thread or a pin is never removed.`
  )
  const ignored = i18n._(msg`Files that Git ignores, such as .env, are deleted with the folder.`)
  const branches = i18n._(
    msg`Their branches stay. A worktree with uncommitted changes, a running thread or a pin is never removed.`
  )
  switch (riskOf(settings, change)) {
    case null:
      return true
    case 'removesWorktrees': {
      const days = settings.agents?.numbers.find(({ key }) => key === 'worktreeSettledDays')?.value ?? 0
      const when =
        days === 0
          ? i18n._(msg`The computer deletes the folder of a worktree as soon as all its threads are settled.`)
          : i18n._(
              msg`${plural(days, {
                one: 'The computer deletes the folder of a worktree # day after its last thread was settled.',
                other: 'The computer deletes the folder of a worktree # days after its last thread was settled.'
              })}`
            )
      const past = i18n._(msg`That goes for worktrees settled earlier too.`)
      return asked(
        i18n._(msg`Remove settled worktrees?`),
        `${when} ${past} ${ignored} ${staying}`,
        i18n._(msg`Remove them`)
      )
    }
    case 'removesSooner':
      return asked(
        i18n._(msg`Remove worktrees sooner?`),
        `${i18n._(msg`Worktrees that are older than this are deleted within the hour.`)} ${ignored} ${staying}`,
        i18n._(msg`Remove sooner`)
      )
    case 'removesInactive': {
      const days = settings.agents?.numbers.find(({ key }) => key === 'worktreeInactiveDays')?.value
      const when =
        days === undefined
          ? i18n._(msg`The computer deletes the folder of a worktree when its threads had no activity for some days.`)
          : i18n._(
              msg`${plural(days, {
                one: 'The computer deletes the folder of a worktree when its threads had no activity for # day.',
                other: 'The computer deletes the folder of a worktree when its threads had no activity for # days.'
              })}`
            )
      return asked(
        i18n._(msg`Delete worktrees of inactive threads?`),
        `${when} ${ignored} ${branches}`,
        i18n._(msg`Delete them`)
      )
    }
    case 'removesMerged':
      return asked(
        i18n._(msg`Delete worktrees whose branch is merged?`),
        `${i18n._(msg`The computer deletes the folder of a worktree once its branch is in the default branch. It looks every hour.`)} ${ignored} ${branches}`,
        i18n._(msg`Delete them`)
      )
    case 'agentsApprove':
      return (
        (await asked(
          i18n._(msg`Let agents approve for you?`),
          i18n._(
            msg`When a sub-thread asks for permission, its parent thread’s agent may allow it once or deny it, up to its own access level. You can still answer first. Protected files, commands with raised rights and work that somebody else asked for always wait for you.`
          ),
          i18n._(msg`Let them approve`)
        )) && (await confirmIdentity(i18n._(msg`Let agents approve permissions`)))
      )
  }
}

// Shows the change at once; the desktop's answer confirms it, and a failure loads what is stored.
export async function applyServerSetting(change: SettingChange) {
  const before = useServerSettings.getState().settings
  if (!before || !(await mayChange(before, change))) return false
  const current = useServerSettings.getState().settings
  if (current) setServerSettings(withChange(current, change))
  return changeServerSetting(change)
}

export function useServerSettingsScreen({ quiet = false }: { quiet?: boolean } = {}) {
  const connected = useConnection((state) => state.status.kind === 'connected')
  const supported = useCapability(CAPABILITY_SERVER_SETTINGS)
  const settings = useServerSettings((state) => state.settings)

  useEffect(() => {
    if (!connected || !supported) return
    loadServerSettings().catch((error: unknown) => {
      if (!quiet) Alert.alert(i18n._(msg`Could not load the desktop’s settings`), errorMessage(error))
    })
  }, [connected, supported, quiet])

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
