import { useEffect, useState } from 'react'

import { Alert, ScrollView, View } from 'react-native'

import { PROTOCOL_VERSION } from '@mood-code/protocol'
import { router } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { GlassCircle } from '@/components/glass'
import { GroupCard, GroupRow, SectionHeader } from '@/components/grouped'
import { Icon, type IconName } from '@/components/icon'
import { SheetHeader } from '@/components/sheet-header'
import { Txt } from '@/components/text'
import { APP_VERSION, forgetDesktop, setAppearance, switchDesktop } from '@/connection/session'
import { type Appearance, type DesktopRecord, loadDeviceKey } from '@/connection/storage'
import { showActions } from '@/lib/action-sheet'
import { keyFingerprint } from '@/lib/fingerprint'
import { isTailscaleHost } from '@/lib/pair-link'
import { relativeTime } from '@/lib/time'
import { useConnection } from '@/stores/connection'
import { useTheme } from '@/theme/use-theme'

const APPEARANCES: { value: Appearance; label: string; icon: IconName }[] = [
  { value: 'system', label: 'Match system', icon: 'halfCircle' },
  { value: 'light', label: 'Light', icon: 'sun' },
  { value: 'dark', label: 'Dark', icon: 'moon' }
]

function desktopSubtitle(
  desktop: DesktopRecord,
  active: boolean,
  status: ReturnType<typeof useConnection.getState>['status']
) {
  if (active && status.kind === 'connected')
    return `Connected · ${status.route === 'tailscale' ? 'Tailscale' : 'Local network'}`
  if (active && status.kind === 'connecting') return 'Connecting…'
  const route = desktop.lastGoodHost && isTailscaleHost(desktop.lastGoodHost) ? ' · Tailscale' : ''
  return desktop.lastSeenAt ? `Last seen ${ago(desktop.lastSeenAt)}${route}` : `Paired ${ago(desktop.pairedAt)}`
}

function ago(at: number) {
  const relative = relativeTime(at)
  return relative === 'now' ? 'just now' : `${relative} ago`
}

function confirmForget(desktop: DesktopRecord) {
  Alert.alert(
    `Remove ${desktop.machineName}?`,
    'This phone forgets the desktop and its key. To use it again, pair from the desktop’s Settings → Devices. Also remove this phone there.',
    [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Remove', style: 'destructive', onPress: () => void forgetDesktop(desktop.id) }
    ]
  )
}

export default function SettingsSheet() {
  const theme = useTheme()
  const insets = useSafeAreaInsets()
  const desktops = useConnection((state) => state.desktops)
  const activeId = useConnection((state) => state.settings.activeDesktopId)
  const appearance = useConnection((state) => state.settings.appearance)
  const status = useConnection((state) => state.status)
  const hello = useConnection((state) => state.hello)
  const [fingerprint, setFingerprint] = useState<string | null>(null)

  useEffect(() => {
    void loadDeviceKey().then((key) => (key ? keyFingerprint(key.publicKey).then(setFingerprint) : undefined))
  }, [])

  const desktopActions = (desktop: DesktopRecord) =>
    showActions(desktop.machineName, [
      ...(desktop.id === activeId ? [] : [{ label: 'Use this desktop', onPress: () => switchDesktop(desktop.id) }]),
      { label: 'Remove desktop', destructive: true, onPress: () => confirmForget(desktop) }
    ])

  return (
    <View style={{ flex: 1 }}>
      {/* The header lives inside the ScrollView: a form sheet stretches its ScrollView over any sibling above it. */}
      <ScrollView stickyHeaderIndices={[0]} contentContainerStyle={{ paddingBottom: insets.bottom + 32 }}>
        <View style={{ backgroundColor: theme.background }}>
          <SheetHeader
            title='Settings'
            right={<GlassCircle icon='close' label='Close' onPress={() => router.back()} />}
          />
        </View>
        <SectionHeader title='Desktops' />
        <GroupCard>
          {desktops.map((desktop) => {
            const active = desktop.id === activeId
            return (
              <GroupRow
                key={desktop.id}
                icon='desktop'
                label={desktop.machineName}
                subtitle={desktopSubtitle(desktop, active, status)}
                trailing={active ? <Icon name='check' size={16} color={theme.tint} weight='semibold' /> : undefined}
                onPress={() => desktopActions(desktop)}
              />
            )
          })}
          <GroupRow
            icon='plus'
            label='Pair another desktop'
            chevron
            onPress={() => {
              router.dismiss()
              router.push('/welcome')
            }}
          />
        </GroupCard>

        <SectionHeader title='Appearance' />
        <GroupCard>
          {APPEARANCES.map((option) => (
            <GroupRow
              key={option.value}
              icon={option.icon}
              label={option.label}
              trailing={
                appearance === option.value ? (
                  <Icon name='check' size={16} color={theme.tint} weight='semibold' />
                ) : undefined
              }
              onPress={() => setAppearance(option.value)}
            />
          ))}
        </GroupCard>

        <SectionHeader title='Security' />
        <GroupCard>
          <GroupRow
            icon='shield'
            label='This phone’s key'
            value={fingerprint ? `${fingerprint.slice(0, 4)} ${fingerprint.slice(4)}` : '—'}
          />
        </GroupCard>
        <Txt variant='caption' tone='secondary' style={{ paddingHorizontal: 23, paddingTop: 8 }}>
          The desktop shows the same code under Settings → Devices.
        </Txt>

        <SectionHeader title='About' />
        <GroupCard>
          <GroupRow icon='info' label='Mood Code' value={APP_VERSION} />
          <GroupRow icon='link' label='Protocol' value={`v${PROTOCOL_VERSION}`} />
          <GroupRow icon='desktop' label='Desktop app' value={hello ? hello.appVersion : 'Not connected'} />
          <GroupRow icon='license' label='Licenses' chevron onPress={() => router.push('/licenses')} />
        </GroupCard>
      </ScrollView>
    </View>
  )
}
