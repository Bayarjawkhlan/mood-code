import { useCallback, useEffect, useState } from 'react'

import { Pressable, RefreshControl, ScrollView, View } from 'react-native'

import { useLingui } from '@lingui/react/macro'
import { CAPABILITY_SIMULATORS, type SimulatorPlatform, type SimulatorView } from '@mood-code/protocol'
import { Redirect, useFocusEffect } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { GlassCircle } from '@/components/glass'
import { GroupCard, SectionHeader } from '@/components/grouped'
import { Icon } from '@/components/icon'
import { StateView } from '@/components/state-view'
import { StatusRing } from '@/components/status-ring'
import { Txt } from '@/components/text'
import { reconnectNow } from '@/connection/session'
import { PageHeader } from '@/features/drawer/page-header'
import { OfflineBanner } from '@/features/pairing/offline-banner'
import { Footnote } from '@/features/settings/rows'
import { loadSimulators, openSimulatorScreen } from '@/features/simulators/actions'
import { KIND_ICONS, STATE_LABELS } from '@/features/simulators/labels'
import { useBusy } from '@/lib/use-busy'
import { useConnection, useKnownCapability } from '@/stores/connection'
import { useSimulators } from '@/stores/simulators'
import { useTheme } from '@/theme/use-theme'

const PLATFORMS: { id: SimulatorPlatform; name: string }[] = [
  { id: 'ios', name: 'iOS' },
  { id: 'android', name: 'Android' }
]

const CHANGING_CHECK_MS = 4000

function DeviceRow({ device, separator }: { device: SimulatorView; separator: boolean }) {
  const theme = useTheme()
  const { t } = useLingui()
  const { id, name, runtime, state, kind, usedBy = [] } = device
  const users = usedBy.map((user) => user.name).join(', ')
  const isRunning = state === 'booted'
  const about = [runtime, t(STATE_LABELS[state])].filter(Boolean).join(' · ')
  return (
    <Pressable
      onPress={() => openSimulatorScreen(id)}
      accessibilityRole='button'
      accessibilityHint={isRunning ? t`Shows its screen` : t`Starts it and shows its screen`}
      style={({ pressed }) => ({ backgroundColor: pressed ? theme.selected : 'transparent' })}
    >
      <View style={{ minHeight: 62, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16 }}>
        <View style={{ width: 24, alignItems: 'center' }}>
          <Icon name={KIND_ICONS[kind]} size={21} color={isRunning ? theme.text : theme.textTertiary} />
        </View>
        <View style={{ flex: 1, paddingVertical: 11, gap: 2 }}>
          <Txt numberOfLines={2} weight={isRunning ? 'medium' : 'regular'}>
            {name}
          </Txt>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            {isRunning ? (
              <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: theme.success }} />
            ) : null}
            <Txt variant='meta' tone='secondary' numberOfLines={2} style={{ flexShrink: 1 }}>
              {about}
            </Txt>
          </View>
          {users === '' ? null : (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <StatusRing state='working' size={12} decorative />
              <Txt variant='meta' color={theme.signal} numberOfLines={2} style={{ flexShrink: 1 }}>
                {t`Used by ${users}`}
              </Txt>
            </View>
          )}
        </View>
        <Icon name='chevronRight' size={13} color={theme.chevron} weight='semibold' />
      </View>
      {separator ? <View style={{ height: 0.5, backgroundColor: theme.separator, marginLeft: 52 }} /> : null}
    </Pressable>
  )
}

export default function SimulatorsScreen() {
  const theme = useTheme()
  const insets = useSafeAreaInsets()
  const { t } = useLingui()
  const supported = useKnownCapability(CAPABILITY_SIMULATORS)
  const statusKind = useConnection((state) => state.status.kind)
  const { devices, notes, error } = useSimulators()
  const [focused, setFocused] = useState(false)
  const [busy, run] = useBusy()
  const connected = statusKind === 'connected'
  const isChanging = devices?.some(({ state }) => state === 'booting' || state === 'shuttingDown') === true

  useFocusEffect(
    useCallback(() => {
      setFocused(true)
      return () => setFocused(false)
    }, [])
  )

  useEffect(() => {
    if (connected && focused) void loadSimulators()
  }, [connected, focused])

  useEffect(() => {
    if (!connected || !focused || !isChanging) return
    const timer = setInterval(() => void loadSimulators(), CHANGING_CHECK_MS)
    return () => clearInterval(timer)
  }, [connected, focused, isChanging])

  if (!supported) return <Redirect href='/' />

  const refresh = async () => {
    if (statusKind === 'offline') reconnectNow()
    await loadSimulators()
  }

  const sections = PLATFORMS.map(({ id, name }) => ({
    id,
    name,
    note: notes.find((note) => note.platform === id)?.text,
    list: (devices ?? []).filter((device) => device.platform === id)
  })).filter(({ note, list }) => note !== undefined || list.length > 0)

  const content = () => {
    if (devices === null && error === null)
      return (
        <View style={{ height: 420 }}>
          <StateView
            loading
            message={statusKind === 'offline' ? t`Waiting for the desktop…` : t`Loading the simulators…`}
          />
        </View>
      )
    if (devices === null)
      return (
        <View style={{ height: 420 }}>
          <StateView
            title={t`Could not load the simulators`}
            message={error ?? undefined}
            action={{ label: t`Try again`, onPress: () => run(refresh) }}
          />
        </View>
      )
    if (sections.length === 0)
      return (
        <View style={{ height: 420 }}>
          <StateView
            title={t`No simulators`}
            message={t`Add one in Xcode or Android Studio on the computer, then come back.`}
          />
        </View>
      )
    return sections.map(({ id, name, note, list }) => (
      <View key={id}>
        <SectionHeader title={name} />
        {note === undefined ? null : (
          <GroupCard style={{ marginBottom: list.length > 0 ? 12 : 0 }}>
            <View style={{ flexDirection: 'row', gap: 12, padding: 16 }}>
              <Icon name='warning' size={18} color={theme.warning} />
              <Txt variant='meta' tone='secondary' selectable style={{ flex: 1 }}>
                {note}
              </Txt>
            </View>
          </GroupCard>
        )}
        {list.length === 0 ? null : (
          <GroupCard>
            {list.map((device, index) => (
              <DeviceRow key={device.id} device={device} separator={index < list.length - 1} />
            ))}
          </GroupCard>
        )}
      </View>
    ))
  }

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: theme.background }}
      contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
      refreshControl={
        <RefreshControl refreshing={busy} onRefresh={() => run(refresh)} tintColor={theme.textSecondary} />
      }
    >
      <View style={{ paddingTop: insets.top + 8, paddingBottom: 6 }}>
        <PageHeader
          title={t`Simulators`}
          right={
            <GlassCircle icon='refresh' label={t`Refresh`} disabled={busy || !connected} onPress={() => run(refresh)} />
          }
        />
        <OfflineBanner />
      </View>
      {content()}
      {devices !== null && devices.length > 0 ? (
        <Footnote>
          {t`These run on the computer. Starting one can take a minute, and the first start some minutes.`}
        </Footnote>
      ) : null}
    </ScrollView>
  )
}
