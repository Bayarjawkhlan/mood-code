import { useEffect, useState } from 'react'

import { ActivityIndicator, Image, View } from 'react-native'

import { Trans, useLingui } from '@lingui/react/macro'
import { router } from 'expo-router'
import Animated from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { Icon } from '@/components/icon'
import { PillButton } from '@/components/state-view'
import { Txt } from '@/components/text'
import { clearPairing, startPairing } from '@/connection/session'
import { takePairLink } from '@/features/pairing/pending-link'
import { appear, disappear } from '@/lib/motion'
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
        <Trans>This phone’s key</Trans>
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
  const { t } = useLingui()
  const pairing = useConnection((state) => state.pairing)
  // Lazy, so the single-use link is taken once per mount.
  const [link] = useState(takePairLink)

  useEffect(() => {
    if (link) void startPairing(link)
    return clearPairing
  }, [link])

  useEffect(() => {
    if (pairing?.phase.kind !== 'paired') return
    const timer = setTimeout(() => router.dismissTo('/'), 900)
    return () => clearTimeout(timer)
  }, [pairing?.phase.kind])

  const machine = pairing?.machineName
  const phase = pairing?.phase ?? (link ? { kind: 'connecting' as const } : null)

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
              <Trans>No pairing link</Trans>
            </Txt>
            <Txt tone='secondary' style={{ textAlign: 'center' }}>
              <Trans>Scan the code on your computer again.</Trans>
            </Txt>
          </>
        ) : phase.kind === 'connecting' ? (
          <>
            <Txt variant='stateTitle' weight='bold' style={{ textAlign: 'center' }}>
              {machine ? t`Connecting to ${machine}` : t`Connecting to your computer`}
            </Txt>
            <ActivityIndicator color={theme.textSecondary} />
          </>
        ) : phase.kind === 'waiting' ? (
          <>
            <Txt variant='stateTitle' weight='bold' style={{ textAlign: 'center' }}>
              {machine ? t`Waiting for approval on ${machine}` : t`Waiting for approval on your computer`}
            </Txt>
            <Txt tone='secondary' style={{ textAlign: 'center' }}>
              <Trans>Choose Allow on the computer. Check that it shows the same key as below before you do.</Trans>
            </Txt>
          </>
        ) : phase.kind === 'paired' ? (
          <Txt variant='stateTitle' weight='bold' style={{ textAlign: 'center' }}>
            {machine ? t`Paired with ${machine}` : t`Paired with your computer`}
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
        <Animated.View entering={appear} exiting={disappear} style={{ marginTop: 32, gap: 12 }}>
          <Fingerprint value={pairing.fingerprint} />
          {phase.kind === 'waiting' ? (
            <Animated.View
              entering={appear}
              exiting={disappear}
              style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 }}
            >
              <ActivityIndicator size='small' color={theme.textSecondary} />
              <Txt variant='meta' tone='secondary'>
                <Trans>Waiting up to a minute…</Trans>
              </Txt>
            </Animated.View>
          ) : null}
        </Animated.View>
      ) : null}

      <View style={{ flex: 1 }} />
      {phase?.kind === 'failed' && phase.retry === 'again' && link ? (
        <Animated.View entering={appear} exiting={disappear}>
          <PillButton label={t`Try again`} kind='primary' grow onPress={() => void startPairing(link)} />
        </Animated.View>
      ) : null}
      {phase === null || phase.kind === 'failed' ? (
        <Animated.View entering={appear} exiting={disappear}>
          <PillButton
            label={t`Scan a new code`}
            kind={phase?.kind === 'failed' && phase.retry === 'again' ? 'secondary' : 'primary'}
            grow
            onPress={() => router.replace('/scan')}
          />
        </Animated.View>
      ) : null}
      {phase?.kind !== 'paired' ? <PillButton label={t`Cancel`} grow onPress={() => router.back()} /> : null}
    </View>
  )
}
