import { type ReactNode, useEffect, useState } from 'react'

import { Alert } from 'react-native'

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
import { errorMessage, request } from '@/connection/session'
import { i18n } from '@/locales/i18n'
import { useCapability, useConnection } from '@/stores/connection'
import { setServerSettings, useServerSettings } from '@/stores/server-settings'

import { Notice, SwitchRow } from './rows'
import { SettingsPage } from './settings-page'
import { TOGGLES, type ToggleSection, visibleToggles } from './toggles'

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

export function ServerTogglesPage({ title, sections }: { title: string; sections: readonly ToggleSection[] }) {
  const { t } = useLingui()
  const { connected, supported, settings } = useServerSettingsScreen()
  const values = new Map(settings?.toggles.map((toggle) => [toggle.key, toggle.value]))

  const content = sections.flatMap((section): ReactNode[] => {
    const keys = visibleToggles(section.keys, values)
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
