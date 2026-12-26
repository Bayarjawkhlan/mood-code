import { useRef, useState } from 'react'

import { ScrollView, type ScrollViewInstance, View } from 'react-native'

import { useLingui } from '@lingui/react/macro'
import type { BotTriggerView } from '@mood-code/protocol'
import { router, useLocalSearchParams } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { Button } from '@/components/button'
import { GlassCircle } from '@/components/glass'
import { SheetHeader } from '@/components/sheet-header'
import { StateView } from '@/components/state-view'
import { Txt } from '@/components/text'
import { approveTrigger, declineTrigger } from '@/features/bots/actions'
import { accessLabel, placeLabel } from '@/features/bots/labels'
import { Banner, Fact } from '@/features/bots/parts'
import { TriggerSwitch, useTriggerState } from '@/features/bots/triggers'
import { useWatchedHome } from '@/features/bots/use-home'
import { openThread } from '@/lib/open-thread'
import { useNow } from '@/lib/use-now'
import { useBot, useBots } from '@/stores/bots'
import { useConnection } from '@/stores/connection'
import { HAIRLINE, RADIUS } from '@/theme/identity'
import { useTheme } from '@/theme/use-theme'

function State({ botId, trigger, paused }: { botId: string; trigger: BotTriggerView; paused: boolean }) {
  const { t } = useLingui()
  const now = useNow(30_000)
  const { next, last } = useTriggerState(trigger, paused, now)
  const lastThread = trigger.lastRun?.threadId ?? null
  return (
    <>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <View style={{ flex: 1 }}>
          <Txt variant='meta' weight='medium'>
            {next}
          </Txt>
          {last ? (
            <Txt variant='caption' tone='secondary'>
              {last}
            </Txt>
          ) : null}
        </View>
        <TriggerSwitch botId={botId} trigger={trigger} />
      </View>
      {lastThread ? <Button label={t`Open the last run`} grow fill onPress={() => openThread(lastThread)} /> : null}
    </>
  )
}

export default function BotTriggerSheet() {
  const theme = useTheme()
  const insets = useSafeAreaInsets()
  const { t } = useLingui()
  const { botId, triggerId } = useLocalSearchParams<{ botId: string; triggerId: string }>()
  const connected = useConnection((state) => state.status.kind === 'connected')
  const bot = useBot(botId)
  const home = useWatchedHome(botId)
  const scroll = useRef<ScrollViewInstance>(null)
  const [busy, setBusy] = useState(false)
  const live = home?.triggers.find((trigger) => trigger.id === triggerId)
  // A proposal stays as it was first shown: a new text must not slip in under a finger on its way to Approve.
  const [read, setRead] = useState(live)
  if (read === undefined && live !== undefined) setRead(live)

  const isProposal = live !== undefined && live.proposedBy !== null
  const trigger = isProposal ? (read ?? live) : live
  const hasChanged = isProposal && trigger?.fingerprint !== live.fingerprint

  const header = (
    <SheetHeader
      title={t`Trigger`}
      left={<GlassCircle icon='close' label={t`Close`} onPress={() => router.back()} />}
    />
  )
  if (!trigger)
    return (
      <View style={{ flex: 1 }}>
        {header}
        {home ? (
          <StateView title={t`This trigger is gone`} message={t`It was removed.`} />
        ) : (
          <StateView loading message={t`Loading the bot…`} />
        )}
      </View>
    )

  const name = bot?.name ?? t`Bot`
  const by = trigger.proposedBy ?? ''
  const repo = trigger.pullRequestsIn

  const latestTrigger = () => useBots.getState().homes[botId]?.triggers.find((candidate) => candidate.id === triggerId)

  const showNew = () => {
    setRead(latestTrigger())
    scroll.current?.scrollTo({ y: 0, animated: false })
  }

  const answer = async (send: () => Promise<boolean>) => {
    setBusy(true)
    const done = await send()
    setBusy(false)
    if (done) return router.back()
    if (latestTrigger()?.fingerprint !== trigger.fingerprint) showNew()
  }

  const changedNotice = (
    <Banner icon='warning'>
      <Txt variant='meta'>{t`This trigger changed since you opened it. Read the new version before you answer.`}</Txt>
      <Button label={t`Show the new version`} fill onPress={showNew} />
    </Banner>
  )

  return (
    <ScrollView ref={scroll} contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}>
      {header}
      <View style={{ paddingHorizontal: 20, gap: 16 }}>
        <Txt variant='stateTitle' weight='semibold' selectable showsHidden>
          {trigger.name}
        </Txt>
        {hasChanged ? changedNotice : null}
        {isProposal ? (
          <Txt variant='meta' tone='secondary' showsHidden>
            {t`${by} asked for this trigger, not you. It never runs before you approve it. The answer is below its whole text.`}
          </Txt>
        ) : (
          <State botId={botId} trigger={trigger} paused={bot?.paused ?? false} />
        )}
        <Fact label={t`When`}>{trigger.when}</Fact>
        <Fact label={t`Works in`}>{placeLabel(t, trigger.worksIn)}</Fact>
        {repo ? (
          <Fact label={t`After a run that changed files`}>{t`Opens a draft pull request in ${repo}`}</Fact>
        ) : null}
        <Fact label={t`Access`}>
          <Txt variant='meta' color={trigger.access === 'full' ? theme.warning : theme.text}>
            {accessLabel(t, trigger.access)}
          </Txt>
        </Fact>
        <Fact label={t`What ${name} is told`}>
          <View
            style={{
              marginTop: 4,
              padding: 14,
              borderRadius: RADIUS,
              borderWidth: HAIRLINE,
              borderColor: theme.line,
              backgroundColor: theme.surfaceGroup
            }}
          >
            <Txt variant='meta' selectable showsHidden>
              {trigger.prompt}
            </Txt>
          </View>
        </Fact>
        {trigger.promptTruncated ? (
          <Txt variant='caption' tone='secondary'>
            {t`The text is cut short here. The computer has all of it.`}
          </Txt>
        ) : null}
        {hasChanged ? changedNotice : null}
        {isProposal && !hasChanged ? (
          <View style={{ gap: 10 }}>
            <Button
              label={t`Approve`}
              kind='primary'
              fill
              disabled={busy || !connected}
              onPress={() => void answer(() => approveTrigger(botId, trigger))}
            />
            <Button
              label={t`Turn down`}
              kind='destructive'
              fill
              disabled={busy || !connected}
              onPress={() => void answer(() => declineTrigger(botId, trigger))}
            />
          </View>
        ) : null}
      </View>
    </ScrollView>
  )
}
