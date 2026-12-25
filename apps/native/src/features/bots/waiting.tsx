import { Pressable, View } from 'react-native'

import { useLingui } from '@lingui/react/macro'
import type { BotTriggerView, BotWaitingView } from '@mood-code/protocol'
import { router } from 'expo-router'

import { Button } from '@/components/button'
import { Icon } from '@/components/icon'
import { Txt } from '@/components/text'
import { AskedLine } from '@/features/bots/asked-line'
import { accessLabel, chatTitle } from '@/features/bots/labels'
import { SectionTitle } from '@/features/bots/parts'
import { ApprovalCard } from '@/features/chat/approval-card'
import { QuestionCard } from '@/features/chat/question-card'
import { openThread } from '@/lib/open-thread'
import { useThread } from '@/stores/threads'
import { RADIUS } from '@/theme/identity'
import { useTheme } from '@/theme/use-theme'

function WaitingThread({ waiting }: { waiting: BotWaitingView }) {
  const theme = useTheme()
  const { t } = useLingui()
  const { threadId } = waiting
  const thread = useThread(threadId)
  const title = chatTitle(t, thread ?? { title: waiting.title })
  const asked = <AskedLine request={waiting.request} access={waiting.access} />
  return (
    <View style={{ paddingHorizontal: 17, paddingBottom: 14 }}>
      <Pressable
        onPress={() => openThread(threadId)}
        accessibilityRole='button'
        accessibilityHint={t`Opens the thread`}
        style={({ pressed }) => ({
          minHeight: 44,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 8,
          opacity: pressed ? 0.6 : 1
        })}
      >
        <Txt variant='meta' weight='medium' showsHidden numberOfLines={2} style={{ flexShrink: 1 }}>
          {title}
        </Txt>
        <Icon name='chevronRight' size={12} color={theme.chevron} weight='semibold' />
      </Pressable>
      <View style={{ gap: 10 }}>
        {waiting.questions.map((question) => (
          <QuestionCard key={question.requestId} threadId={threadId} question={question} asked={asked} />
        ))}
        {waiting.approvals.map((approval) => (
          <ApprovalCard
            key={approval.requestId}
            threadId={threadId}
            approval={approval}
            canAllowThread={thread?.bot?.role === 'worker'}
            asked={asked}
          />
        ))}
      </View>
    </View>
  )
}

function Proposal({ botId, trigger }: { botId: string; trigger: BotTriggerView }) {
  const theme = useTheme()
  const { t } = useLingui()
  const { name, proposedBy, when } = trigger
  const by = proposedBy ?? ''
  const access = accessLabel(t, trigger.access)
  return (
    <View
      style={{
        marginHorizontal: 17,
        marginBottom: 14,
        padding: 16,
        gap: 10,
        borderRadius: RADIUS,
        backgroundColor: theme.warningSurface
      }}
    >
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Icon name='automation' size={17} color={theme.warning} style={{ marginTop: 3 }} />
        <Txt weight='semibold' showsHidden style={{ flex: 1 }}>
          {t`${by} asked for the trigger “${name}”`}
        </Txt>
      </View>
      <View style={{ gap: 2 }}>
        <Txt variant='meta' tone='secondary' showsHidden>
          {when}
        </Txt>
        <Txt variant='meta' tone='secondary'>
          {t`Runs with ${access}`}
        </Txt>
      </View>
      <Button
        label={t`Read and answer`}
        kind='primary'
        fill
        onPress={() => router.push({ pathname: '/bot/[botId]/trigger', params: { botId, triggerId: trigger.id } })}
      />
    </View>
  )
}

type Props = { botId: string; waiting: BotWaitingView[]; proposals: BotTriggerView[] }

export function Waiting({ botId, waiting, proposals }: Props) {
  const { t } = useLingui()
  const count =
    proposals.length + waiting.reduce((sum, entry) => sum + entry.approvals.length + entry.questions.length, 0)
  if (count === 0) return null
  return (
    <View>
      <SectionTitle title={t`Waiting for your answer`} count={count} />
      {waiting.map((entry) => (
        <WaitingThread key={entry.threadId} waiting={entry} />
      ))}
      {proposals.map((trigger) => (
        <Proposal key={trigger.id} botId={botId} trigger={trigger} />
      ))}
    </View>
  )
}
