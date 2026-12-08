import { useEffect, useRef } from 'react'

import { ActivityIndicator, Image, View } from 'react-native'

import { router } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { Icon } from '@/components/icon'
import { PillButton } from '@/components/state-view'
import { Txt } from '@/components/text'
import { clearPairing, startPairing } from '@/connection/session'
import { takePairLink } from '@/features/pairing/pending-link'
import type { PairLink } from '@/lib/pair-link'
import { useConnection } from '@/stores/connection'
import { useTheme } from '@/theme/use-theme'

const MARK = require('../../assets/mark.png') as number

function Fingerprint({ value }: { value: string }) {
  const theme = useTheme()
  return (
    <View
      style={{
        alignItems: 'center',
        gap: 6,
        paddingVertical: 18,
        paddingHorizontal: 24,
        borderRadius: 22,
        borderCurve: 'continuous',
        backgroundColor: theme.surfaceGroup
      }}
    >
      <Txt
        variant='caption'
        weight='semibold'
        tone='secondary'
        style={{ letterSpacing: 0.8, textTransform: 'uppercase' }}
      >
        This phone's key
      </Txt>
      <Txt
        mono
        selectable
        style={{ fontSize: 30, lineHeight: 38, letterSpacing: 4 }}
        accessibilityLabel={value.split('').join(' ')}
      >
        {`${value.slice(0, 4)} ${value.slice(4)}`}
      </Txt>
    </View>
  )
}

export default function PairScreen() {
  const theme = useTheme()
  const insets = useSafeAreaInsets()
  const pairing = useConnection((state) => state.pairing)
  const link = useRef<PairLink | null>(null)

  useEffect(() => {
    link.current = takePairLink()
    if (link.current) void startPairing(link.current)
    return clearPairing
  }, [])

  useEffect(() => {
    if (pairing?.phase.kind !== 'paired') return
    const timer = setTimeout(() => router.dismissTo('/'), 900)
    return () => clearTimeout(timer)
  }, [pairing?.phase.kind])

  const machine = pairing?.machineName ?? 'your computer'
  const phase = pairing?.phase ?? (link.current ? { kind: 'connecting' as const } : null)

  return (
    <View
      style={{
        flex: 1,
        backgroundColor: theme.background,
        paddingTop: insets.top + 64,
        paddingBottom: insets.bottom + 24,
        paddingHorizontal: 28
      }}
    >
      <View style={{ alignItems: 'center', gap: 16 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
          <Image source={MARK} style={{ width: 56, height: 56 }} />
          <Icon
            name={phase?.kind === 'failed' ? 'xCircle' : phase?.kind === 'paired' ? 'checkCircle' : 'link'}
            size={22}
            color={
              phase?.kind === 'failed' ? theme.danger : phase?.kind === 'paired' ? theme.success : theme.textTertiary
            }
          />
          <View
            style={{
              width: 56,
              height: 56,
              borderRadius: 16,
              borderCurve: 'continuous',
              backgroundColor: theme.surfaceGroup,
              alignItems: 'center',
              justifyContent: 'center'
            }}
          >
            <Icon name='desktop' size={28} color={theme.text} />
          </View>
        </View>
        {phase === null ? (
          <>
            <Txt variant='stateTitle' weight='bold'>
              No pairing link
            </Txt>
            <Txt tone='secondary' style={{ textAlign: 'center' }}>
              Scan the code on your computer again.
            </Txt>
          </>
        ) : phase.kind === 'connecting' ? (
          <>
            <Txt variant='stateTitle' weight='bold' style={{ textAlign: 'center' }}>
              Connecting to {machine}
            </Txt>
            <ActivityIndicator color={theme.textSecondary} />
          </>
        ) : phase.kind === 'waiting' ? (
          <>
            <Txt variant='stateTitle' weight='bold' style={{ textAlign: 'center' }}>
              Waiting for approval on {machine}
            </Txt>
            <Txt tone='secondary' style={{ textAlign: 'center' }}>
              Choose Allow on the computer. Check that it shows the same key as below before you do.
            </Txt>
          </>
        ) : phase.kind === 'paired' ? (
          <Txt variant='stateTitle' weight='bold' style={{ textAlign: 'center' }}>
            Paired with {machine}
          </Txt>
        ) : (
          <>
            <Txt variant='stateTitle' weight='bold' style={{ textAlign: 'center' }}>
              {phase.title}
            </Txt>
            <Txt tone='secondary' selectable style={{ textAlign: 'center' }}>
              {phase.message}
            </Txt>
          </>
        )}
      </View>

      {pairing?.fingerprint && phase && phase.kind !== 'failed' ? (
        <View style={{ marginTop: 32, gap: 12 }}>
          <Fingerprint value={pairing.fingerprint} />
          {phase.kind === 'waiting' ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
              <ActivityIndicator size='small' color={theme.textSecondary} />
              <Txt variant='meta' tone='secondary'>
                Waiting up to a minute…
              </Txt>
            </View>
          ) : null}
        </View>
      ) : null}

      <View style={{ flex: 1 }} />
      {phase?.kind === 'failed' && phase.retry === 'again' && link.current ? (
        <PillButton
          label='Try again'
          kind='primary'
          grow
          onPress={() => link.current && void startPairing(link.current)}
        />
      ) : null}
      {phase === null || phase.kind === 'failed' ? (
        <PillButton
          label='Scan a new code'
          kind={phase?.kind === 'failed' && phase.retry === 'again' ? 'secondary' : 'primary'}
          grow
          onPress={() => router.replace('/scan')}
        />
      ) : null}
      {phase?.kind !== 'paired' ? <PillButton label='Cancel' grow onPress={() => router.back()} /> : null}
    </View>
  )
}
