import { useMemo } from 'react'

import { Alert, View } from 'react-native'

import { msg } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { router } from 'expo-router'

import { GlassCircle } from '@/components/glass'
import { GroupCard, GroupRow, SectionHeader } from '@/components/grouped'
import { forgetDesktop, switchDesktop } from '@/connection/session'
import type { DesktopRecord } from '@/connection/storage'
import { Footnote } from '@/features/settings/rows'
import { SettingsPage } from '@/features/settings/settings-page'
import { environmentNames } from '@/features/threads/utils'
import { showActions } from '@/lib/action-sheet'
import { timeAgo } from '@/lib/time'
import type { Translate } from '@/locales/i18n'
import { type ConnectionStatus, useConnection } from '@/stores/connection'
import { useThreads } from '@/stores/threads'
import type { Palette } from '@/theme/palette'
import { useTheme } from '@/theme/use-theme'

type Presence = 'connected' | 'connecting' | 'offline'

function presenceOf(status: ConnectionStatus): Presence {
  if (status.kind === 'connected') return 'connected'
  if (status.kind === 'connecting') return 'connecting'
  return 'offline'
}

function dotColor(theme: Palette, presence: Presence) {
  switch (presence) {
    case 'connected':
      return theme.success
    case 'connecting':
      return theme.warning
    case 'offline':
      return theme.textDisabled
  }
}

function StatusDot({ presence }: { presence: Presence }) {
  const theme = useTheme()
  return (
    <View style={{ width: 18, alignItems: 'center' }}>
      <View style={{ width: 9, height: 9, borderRadius: 4.5, backgroundColor: dotColor(theme, presence) }} />
    </View>
  )
}

function desktopDetail(t: Translate, desktop: DesktopRecord, active: boolean, status: ConnectionStatus) {
  if (active) {
    switch (status.kind) {
      case 'connected':
        return status.route === 'tailscale' ? t(msg`Connected · Tailscale`) : t(msg`Connected · Local network`)
      case 'connecting':
        return t(msg`Connecting…`)
      case 'idle':
      case 'offline':
        return t(msg`Offline`)
    }
  }
  const ago = timeAgo(t, desktop.lastSeenAt ?? desktop.pairedAt)
  return t(msg`Offline · seen ${ago}`)
}

function environmentDetail(t: Translate, presence: Presence) {
  switch (presence) {
    case 'connected':
      return t(msg`Connected`)
    case 'connecting':
      return t(msg`Connecting…`)
    case 'offline':
      return t(msg`Offline`)
  }
}

function confirmForget(t: Translate, desktop: DesktopRecord) {
  const name = desktop.machineName
  Alert.alert(
    t(msg`Forget ${name}?`),
    t(
      msg`This phone forgets the desktop and its key. To use it again, pair from the desktop’s Settings → Devices. Remove this phone there too, or it can keep sending notifications here.`
    ),
    [
      { text: t(msg`Cancel`), style: 'cancel' },
      { text: t(msg`Forget`), style: 'destructive', onPress: () => void forgetDesktop(desktop.id) }
    ]
  )
}

export default function EnvironmentsScreen() {
  const { t } = useLingui()
  const desktops = useConnection((state) => state.desktops)
  const activeId = useConnection((state) => state.settings.activeDesktopId)
  const status = useConnection((state) => state.status)
  const projects = useThreads((state) => state.projects)
  const reached = useMemo(() => environmentNames(projects).filter((name): name is string => name !== null), [projects])
  const activeName = desktops.find((desktop) => desktop.id === activeId)?.machineName ?? ''
  const activePresence = presenceOf(status)

  const pair = () => router.replace('/welcome')

  const desktopActions = (desktop: DesktopRecord) =>
    showActions(desktop.machineName, [
      ...(desktop.id === activeId ? [] : [{ label: t`Use this desktop`, onPress: () => switchDesktop(desktop.id) }]),
      { label: t`Forget desktop`, destructive: true, onPress: () => confirmForget(t, desktop) }
    ])

  return (
    <SettingsPage
      title={t`Environments`}
      right={<GlassCircle icon='plus' label={t`Pair another desktop`} onPress={pair} />}
    >
      <SectionHeader title={t`Desktops`} />
      <GroupCard>
        {desktops.map((desktop) => {
          const active = desktop.id === activeId
          const presence = active ? activePresence : 'offline'
          return (
            <GroupRow
              key={desktop.id}
              leading={<StatusDot presence={presence} />}
              label={desktop.machineName}
              subtitle={desktopDetail(t, desktop, active, status)}
              value={t`Desktop`}
              chevron
              onPress={() => desktopActions(desktop)}
            />
          )
        })}
      </GroupCard>
      <Footnote>
        <Trans>Tap a desktop to use it or forget it. The phone talks to one desktop at a time.</Trans>
      </Footnote>

      {reached.length > 0 ? (
        <>
          <SectionHeader title={t`Reached through ${activeName}`} />
          <GroupCard>
            {reached.map((name) => (
              <GroupRow
                key={name}
                leading={<StatusDot presence={activePresence} />}
                label={name}
                subtitle={environmentDetail(t, activePresence)}
                value={t`Environment`}
              />
            ))}
          </GroupCard>
          <Footnote>
            <Trans>
              These computers are environments of the desktop. Their threads come through it, so they are only as
              connected as it is.
            </Trans>
          </Footnote>
        </>
      ) : null}
    </SettingsPage>
  )
}
