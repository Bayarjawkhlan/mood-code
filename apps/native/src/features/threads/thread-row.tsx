import { memo } from 'react'

import { Pressable, View } from 'react-native'

import { Trans, useLingui } from '@lingui/react/macro'
import type { ProjectView, PullRequestView, ThreadSummary, TurnSubThreadsView } from '@mood-code/protocol'

import { BotFace } from '@/components/bot-face'
import { Icon } from '@/components/icon'
import { ProjectIcon } from '@/components/project-icon'
import { ProviderMark } from '@/components/provider-mark'
import { StatusRing } from '@/components/status-ring'
import { Txt } from '@/components/text'
import { chatTitle } from '@/features/bots/labels'
import { type SwipePrimary, SwipeRow, useRowAccessibilityActions } from '@/features/threads/swipe-row'
import { showRowActions } from '@/features/threads/thread-actions'
import { runningSubagents, subagentsRunningLabel } from '@/features/threads/utils'
import { openThread } from '@/lib/open-thread'
import { relativeTime, untilTime } from '@/lib/time'
import { useBot } from '@/stores/bots'
import { isOnBotPage } from '@/stores/threads'
import { useTheme } from '@/theme/use-theme'

function StatusLabel({ thread, now }: { thread: ThreadSummary; now: number }) {
  const theme = useTheme()
  const { t } = useLingui()
  if (thread.status === 'running')
    return (
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
        <StatusRing state='working' decorative />
        <Txt variant='label' weight='medium' color={theme.signal}>
          <Trans>Working</Trans>
        </Txt>
      </View>
    )
  if ((thread.pendingQuestions ?? 0) > 0 && thread.pendingApprovals === 0)
    return (
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
        <StatusRing state='needsYou' decorative />
        <Txt variant='label' weight='medium' color={theme.warn}>
          <Trans>Needs input</Trans>
        </Txt>
      </View>
    )
  if (thread.status === 'waitingApproval' || thread.pendingApprovals > 0)
    return (
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
        <StatusRing state='needsYou' decorative />
        <Txt variant='label' weight='medium' color={theme.warn}>
          <Trans>Needs approval</Trans>
        </Txt>
      </View>
    )
  if (thread.limit) {
    const resets = thread.limit.resetsAt ? untilTime(t, thread.limit.resetsAt, now) : null
    return (
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
        <Icon name='limit' size={14} color={theme.warn} />
        <Txt variant='label' weight='medium' color={theme.warn}>
          {resets ? t`Usage limit · ${resets}` : t`Usage limit`}
        </Txt>
      </View>
    )
  }
  if (thread.status === 'snoozed') {
    const until = thread.snoozedUntil ? untilTime(t, thread.snoozedUntil, now) : null
    return (
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
        <StatusRing state='snoozed' decorative />
        <Txt variant='label' tone='secondary'>
          {until ? t`Snoozed · ${until}` : t`Snoozed`}
        </Txt>
      </View>
    )
  }
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
      {thread.unread ? <StatusRing state='doneUnread' size={10} decorative /> : null}
      <Txt variant='label' tone='secondary' style={{ fontVariant: ['tabular-nums'] }}>
        {relativeTime(t, thread.lastActivityAt, now)}
      </Txt>
    </View>
  )
}

function PullRequestBadge({ pullRequest }: { pullRequest: PullRequestView }) {
  const theme = useTheme()
  const { t } = useLingui()
  const { number } = pullRequest
  const color = {
    open: theme.success,
    draft: theme.textSecondary,
    merged: theme.merged,
    closed: theme.danger
  }[pullRequest.state]
  return (
    <View
      accessible
      accessibilityLabel={t`Pull request #${number}`}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 2 }}
    >
      <Icon name='pullRequest' size={12} color={color} />
      <Txt variant='small' mono color={color}>
        #{number}
      </Txt>
    </View>
  )
}

function SubagentsBadge({ counts }: { counts: TurnSubThreadsView }) {
  const theme = useTheme()
  const { t } = useLingui()
  const { running, started } = counts
  return (
    <View
      accessible
      accessibilityLabel={subagentsRunningLabel(t, counts)}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 3 }}
    >
      <Icon name='subagent' size={12} color={theme.textSecondary} />
      <Txt variant='small' mono tone='secondary'>
        {running}/{started}
      </Txt>
    </View>
  )
}

type RowProps = {
  thread: ThreadSummary
  project: ProjectView | undefined
  environment?: string
  now: number
  swipe?: SwipePrimary
}

export const ThreadRow = memo(function ThreadRow({ thread, project, environment, now, swipe }: RowProps) {
  const theme = useTheme()
  const { t } = useLingui()
  const faded = thread.status === 'running'
  const queued = thread.queued
  const preview = thread.preview || ' '
  const bot = useBot(thread.bot?.botId)
  const onBotPage = isOnBotPage(thread)
  const projectName = thread.scheduleId ? t`Automation run` : (project?.name ?? t`No project`)
  const place = onBotPage
    ? (bot?.name ?? t`Bot`)
    : [projectName, bot?.name, environment].filter((part) => part !== undefined).join(' · ')
  const actions = useRowAccessibilityActions(thread)
  const subagents = runningSubagents(thread)
  return (
    <SwipeRow thread={thread} primary={swipe}>
      <Pressable
        onPress={() => openThread(thread.id)}
        onLongPress={() => showRowActions(thread)}
        accessibilityRole='button'
        accessibilityHint={t`Opens the thread`}
        {...actions}
        style={({ pressed }) => ({ backgroundColor: pressed ? theme.surfaceGroup : theme.background })}
      >
        <View style={{ paddingLeft: 17, paddingTop: 15, paddingBottom: 14, paddingRight: 18, gap: 5 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, opacity: faded ? 0.55 : 1 }}>
              {onBotPage && bot ? <BotFace face={bot.face} size={20} /> : <ProjectIcon project={project} size={14} />}
              <Txt variant='meta' tone='secondary' numberOfLines={1} style={{ flexShrink: 1 }}>
                {place}
              </Txt>
              {thread.pinned ? <Icon name='pin' size={11} color={theme.textTertiary} /> : null}
            </View>
            <StatusLabel thread={thread} now={now} />
          </View>
          <View style={{ opacity: faded ? 0.55 : 1, gap: 4 }}>
            <Txt variant='rowTitle' weight='medium' numberOfLines={2}>
              {chatTitle(t, thread)}
            </Txt>
            <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 12 }}>
              <Txt variant='small' tone='secondary' numberOfLines={1} style={{ flex: 1 }}>
                {thread.queued > 0 ? t`${queued} queued · ${preview}` : preview}
              </Txt>
              {subagents ? <SubagentsBadge counts={subagents} /> : null}
              {thread.pullRequest ? <PullRequestBadge pullRequest={thread.pullRequest} /> : null}
              <ProviderMark agent={thread.agent} />
            </View>
          </View>
        </View>
      </Pressable>
      <View style={{ height: 0.5, backgroundColor: theme.separator, marginLeft: 17 }} />
    </SwipeRow>
  )
})

export const SettledRow = memo(function SettledRow({ thread, project, now }: RowProps) {
  const theme = useTheme()
  const { t } = useLingui()
  const actions = useRowAccessibilityActions(thread)
  return (
    <SwipeRow thread={thread}>
      <Pressable
        onPress={() => openThread(thread.id)}
        onLongPress={() => showRowActions(thread)}
        accessibilityRole='button'
        {...actions}
        style={({ pressed }) => ({ backgroundColor: pressed ? theme.surfaceGroup : theme.background })}
      >
        <View style={{ height: 44, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 17, gap: 10 }}>
          <View style={{ opacity: 0.6 }}>
            <ProjectIcon project={project} size={14} />
          </View>
          <Txt tone='secondary' numberOfLines={1} style={{ flex: 1 }}>
            {thread.title}
          </Txt>
          <Txt variant='small' tone='secondary' mono>
            {relativeTime(t, thread.settledAt ?? thread.lastActivityAt, now)}
          </Txt>
        </View>
      </Pressable>
    </SwipeRow>
  )
})

export function SettledDivider({
  count,
  expanded,
  onPress
}: {
  count: number
  expanded: boolean
  onPress: () => void
}) {
  const theme = useTheme()
  const { t } = useLingui()
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole='button'
      accessibilityState={{ expanded }}
      style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 17, height: 54, gap: 12 }}
    >
      <Txt variant='meta' tone='secondary'>
        {expanded ? t`Settled` : t`Settled (${count})`}
      </Txt>
      <View style={{ flex: 1, height: 1, backgroundColor: theme.rule }} />
      <Icon name={expanded ? 'chevronUp' : 'chevronDown'} size={13} color={theme.textSecondary} weight='semibold' />
    </Pressable>
  )
}
