import { useCallback, useEffect, useRef, useState } from 'react'

import { ScrollView, type ScrollViewInstance, StyleSheet, View } from 'react-native'

import { useLingui } from '@lingui/react/macro'
import type { AutomationImprovement } from '@mood-code/protocol'
import { withHiddenNamed } from '@mood-code/protocol/hidden'
import * as Haptics from 'expo-haptics'
import { router, useLocalSearchParams } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { Button } from '@/components/button'
import { StateView } from '@/components/state-view'
import { Txt } from '@/components/text'
import { errorMessage, request } from '@/connection/session'
import { loadAutomation } from '@/features/automations/actions'
import { Banner } from '@/features/bots/parts'
import { CancelHeader } from '@/features/jobs/sheet'
import { tellFailure } from '@/features/looks/tell-failure'
import { useBusy } from '@/lib/use-busy'
import { useConnection } from '@/stores/connection'
import { useSchedules } from '@/stores/schedules'
import { HAIRLINE, RADIUS } from '@/theme/identity'
import { useTheme } from '@/theme/use-theme'

export default function AutomationImprovementSheet() {
  const theme = useTheme()
  const { t } = useLingui()
  const insets = useSafeAreaInsets()
  const { scheduleId } = useLocalSearchParams<{ scheduleId: string }>()
  const connected = useConnection((state) => state.status.kind === 'connected')
  const name = useSchedules((state) => state.details[scheduleId]?.schedule.name)
  const scroll = useRef<ScrollViewInstance>(null)
  // It stays as it was read, and a newer one is shown only after an answer was refused.
  const [read, setRead] = useState<AutomationImprovement | null | undefined>(undefined)
  const [error, setError] = useState<string | null>(null)
  const [isChanged, setChanged] = useState(false)
  const [busy, run] = useBusy()

  const load = useCallback(
    () =>
      loadAutomation(scheduleId).then(
        ({ improvement }) => {
          setError(null)
          setRead(improvement)
        },
        (failure: unknown) => setError(errorMessage(failure))
      ),
    [scheduleId]
  )

  useEffect(() => {
    void load()
  }, [load])

  const header = <CancelHeader title={t`Better instructions`} />
  if (!read)
    return (
      <View style={{ flex: 1 }}>
        {header}
        {error !== null ? (
          <StateView
            title={t`Could not load the instructions`}
            message={error}
            action={{ label: t`Try again`, onPress: () => void load() }}
          />
        ) : read === null ? (
          <StateView title={t`Nothing to answer`} message={t`The suggestion was answered already.`} />
        ) : (
          <StateView loading message={t`Loading the instructions…`} />
        )}
      </View>
    )

  const answer = async (apply: boolean) => {
    const { fingerprint } = read
    try {
      await request({ type: 'answerAutomationImprovement', scheduleId, apply, fingerprint })
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
      void loadAutomation(scheduleId).catch(() => undefined)
      router.back()
    } catch (failure) {
      await tellFailure(t`Could not answer`, failure, load)
      const now = await loadAutomation(scheduleId).catch(() => null)
      if (!now) return
      setChanged(now.improvement !== null && now.improvement.fingerprint !== fingerprint)
      setRead(now.improvement)
      scroll.current?.scrollTo({ y: 0, animated: false })
    }
  }

  return (
    <ScrollView ref={scroll} contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}>
      {header}
      <View style={{ paddingHorizontal: 20, gap: 16 }}>
        {isChanged ? (
          <Banner icon='warning'>{t`The suggestion changed since you opened it. This is the new one.`}</Banner>
        ) : null}
        {name ? (
          <Txt variant='stateTitle' weight='semibold' showsHidden>
            {name}
          </Txt>
        ) : null}
        <Txt variant='meta' tone='secondary'>
          {t`After a run its agent wrote down how the instructions could be better. Nothing changes before you say so.`}
        </Txt>
        <View
          style={{
            borderRadius: RADIUS,
            borderWidth: HAIRLINE,
            borderColor: theme.line,
            backgroundColor: theme.surfaceCode,
            overflow: 'hidden',
            paddingVertical: 6
          }}
        >
          {read.lines.map(({ kind, text: line }, index) => {
            const text = withHiddenNamed(line)
            const tone = kind === 'added' ? theme.success : kind === 'removed' ? theme.danger : null
            return (
              <View
                key={index}
                accessible
                accessibilityLabel={
                  kind === 'added' ? t`Added: ${text}` : kind === 'removed' ? t`Removed: ${text}` : text
                }
                style={{ flexDirection: 'row', paddingHorizontal: 12, paddingVertical: 2, gap: 8 }}
              >
                {tone ? <View style={[StyleSheet.absoluteFill, { backgroundColor: tone, opacity: 0.12 }]} /> : null}
                <Txt variant='codeSmall' mono color={tone ?? theme.textTertiary} style={{ lineHeight: 19, width: 10 }}>
                  {kind === 'added' ? '+' : kind === 'removed' ? '−' : ' '}
                </Txt>
                <Txt variant='codeSmall' mono selectable showsHidden style={{ flex: 1, lineHeight: 19 }}>
                  {line}
                </Txt>
              </View>
            )
          })}
        </View>
        <View style={{ gap: 10 }}>
          <Button
            label={t`Use the new instructions`}
            kind='primary'
            fill
            disabled={busy || !connected}
            onPress={() => run(() => answer(true))}
          />
          <Button
            label={t`Keep the old ones`}
            fill
            disabled={busy || !connected}
            onPress={() => run(() => answer(false))}
          />
        </View>
      </View>
    </ScrollView>
  )
}
