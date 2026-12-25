import { useCallback, useEffect, useRef, useState } from 'react'

import { ScrollView, type ScrollViewInstance, View } from 'react-native'

import { useLingui } from '@lingui/react/macro'
import type { AutomationProposalView } from '@mood-code/protocol'
import { RequestError } from '@mood-code/protocol/client'
import { withHiddenNamed } from '@mood-code/protocol/hidden'
import * as Haptics from 'expo-haptics'
import { router, useLocalSearchParams } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { Button } from '@/components/button'
import { Icon } from '@/components/icon'
import { StateView } from '@/components/state-view'
import { Txt } from '@/components/text'
import { SLOW_TIMEOUT_MS } from '@/connection/once'
import { errorMessage, isUnanswered, request } from '@/connection/session'
import { PROPOSAL_STATES, PROPOSAL_TITLES } from '@/features/automations/labels'
import { Banner } from '@/features/bots/parts'
import { CancelHeader } from '@/features/jobs/sheet'
import { tellFailure } from '@/features/looks/tell-failure'
import { confirmIdentity } from '@/features/security/confirm-identity'
import { useBusy } from '@/lib/use-busy'
import { useConnection } from '@/stores/connection'
import { HAIRLINE, RADIUS } from '@/theme/identity'
import { useTheme } from '@/theme/use-theme'

type DetailProps = { detail: AutomationProposalView['details'][number] }

function Detail({ detail: { label, text, risky, exact } }: DetailProps) {
  const theme = useTheme()
  const { t } = useLingui()
  return (
    <View style={{ gap: 4 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        {risky ? <Icon name='warning' size={13} color={theme.warning} /> : null}
        <Txt variant='caption' showsHidden color={risky ? theme.warning : theme.textSecondary} style={{ flex: 1 }}>
          {risky ? t`${label}, read this closely` : label}
        </Txt>
      </View>
      {exact ? (
        <View
          style={{
            padding: 12,
            borderRadius: RADIUS,
            borderWidth: HAIRLINE,
            borderColor: risky ? theme.warning : theme.line,
            backgroundColor: theme.surfaceCode
          }}
        >
          <Txt variant='codeSmall' mono selectable showsHidden style={{ lineHeight: 18 }}>
            {text}
          </Txt>
        </View>
      ) : (
        <Txt variant='meta' selectable showsHidden>
          {text}
        </Txt>
      )}
    </View>
  )
}

export default function AutomationProposalSheet() {
  const { t } = useLingui()
  const insets = useSafeAreaInsets()
  const { threadId, proposalId } = useLocalSearchParams<{ threadId: string; proposalId: string }>()
  const connected = useConnection((state) => state.status.kind === 'connected')
  const scroll = useRef<ScrollViewInstance>(null)
  const [read, setRead] = useState<AutomationProposalView | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [isChanged, setChanged] = useState(false)
  const [busy, run] = useBusy()

  const load = useCallback(
    () =>
      request({ type: 'getAutomationProposal', threadId, proposalId }).then(
        ({ proposal }) => {
          setError(null)
          setRead(proposal)
          return proposal
        },
        (failure: unknown) => {
          setError(errorMessage(failure))
          return null
        }
      ),
    [proposalId, threadId]
  )

  useEffect(() => {
    void load()
  }, [load])

  const header = <CancelHeader title={t`Proposal`} />
  if (!read)
    return (
      <View style={{ flex: 1 }}>
        {header}
        {error === null ? (
          <StateView loading message={t`Loading the proposal…`} />
        ) : (
          <StateView
            title={t`Could not load the proposal`}
            message={error}
            action={{ label: t`Try again`, onPress: () => void load() }}
          />
        )}
      </View>
    )

  const { action, status, sentence, details, fingerprint, scheduleId } = read
  const name = withHiddenNamed(read.name)
  const answer = async (approve: boolean) => {
    if (approve && details.some(({ risky }) => risky) && !(await confirmIdentity(t`Approve “${name}”`))) return
    try {
      const result = await request(
        { type: 'answerAutomationProposal', threadId, proposalId, approve, ...(approve && { fingerprint }) },
        SLOW_TIMEOUT_MS
      )
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
      router.back()
      if (result.scheduleId !== null)
        router.push({ pathname: '/schedule/[scheduleId]', params: { scheduleId: result.scheduleId } })
    } catch (failure) {
      const now = await load()
      const isStale = failure instanceof RequestError && failure.code === 'invalidState'
      setChanged(now !== null && now.status === 'asking' && now.fingerprint !== fingerprint)
      scroll.current?.scrollTo({ y: 0, animated: false })
      // A changed or answered proposal says so itself once it is read again.
      if (now === null || isUnanswered(failure) || !isStale)
        await tellFailure(t`Could not answer the proposal`, failure, async () => undefined)
    }
  }

  return (
    <ScrollView ref={scroll} contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}>
      {header}
      <View style={{ paddingHorizontal: 20, gap: 16 }}>
        {isChanged ? (
          <Banner icon='warning'>{t`The proposal changed since you opened it, so nothing was done. This is the new one.`}</Banner>
        ) : null}
        <View style={{ gap: 4 }}>
          <Txt variant='caption' tone='secondary'>
            {t(PROPOSAL_TITLES[action])}
          </Txt>
          <Txt variant='stateTitle' weight='semibold' showsHidden accessibilityRole='header'>
            {read.name}
          </Txt>
          {sentence === '' ? null : (
            <Txt tone='secondary' showsHidden>
              {sentence}
            </Txt>
          )}
        </View>
        {status === 'asking' ? null : <Banner icon='info'>{t(PROPOSAL_STATES[status])}</Banner>}
        {details.map((detail, index) => (
          <Detail key={index} detail={detail} />
        ))}
        {status === 'asking' ? (
          <View style={{ gap: 10, paddingTop: 4 }}>
            <Button
              label={t`Approve`}
              kind='primary'
              fill
              disabled={busy || !connected}
              onPress={() => run(() => answer(true))}
            />
            <Button label={t`Turn down`} fill disabled={busy || !connected} onPress={() => run(() => answer(false))} />
          </View>
        ) : scheduleId !== null && action !== 'delete' ? (
          <Button
            label={t`Open the automation`}
            fill
            onPress={() => {
              router.back()
              router.push({ pathname: '/schedule/[scheduleId]', params: { scheduleId } })
            }}
          />
        ) : null}
      </View>
    </ScrollView>
  )
}
