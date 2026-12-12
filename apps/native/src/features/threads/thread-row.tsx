import { memo } from 'react'

import { Pressable, View } from 'react-native'

import { Trans, useLingui } from '@lingui/react/macro'
import type { ProjectView, PullRequestView, ThreadSummary, TurnSubThreadsView } from '@mood-code/protocol'
import { router } from 'expo-router'

import { Icon } from '@/components/icon'
import { ProjectIcon } from '@/components/project-icon'
import { ProviderMark } from '@/components/provider-mark'
import { Spinner } from '@/components/spinner'
import { Txt } from '@/components/text'
import { type SwipePrimary, SwipeRow, useRowAccessibilityActions } from '@/features/threads/swipe-row'
import { markUnread } from '@/features/threads/thread-actions'
import { runningSubagents, subagentsRunningLabel } from '@/features/threads/utils'
import { showActions } from '@/lib/action-sheet'
import { relativeTime, untilTime } from '@/lib/time'
import { useTheme } from '@/theme/use-theme'

function StatusLabel({ thread, now }: { thread: ThreadSummary; now: number }) {
  const theme = useTheme()
  const { t } = useLingui()
  if (thread.status === 'running')
    return (
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
        <Spinner color={theme.working} />
        <Txt variant='meta' weight='semibold' color={theme.working}>
          <Trans>Working</Trans>
        </Txt>
      </View>
    )
  if ((thread.pendingQuestions ?? 0) > 0 && thread.pendingApprovals === 0)
    return (
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
        <Icon name='bubble' size={15} color={theme.warning} />
        <Txt variant='meta' weight='semibold' color={theme.warning}>
          <Trans>Needs input</Trans>
        </Txt>
      </View>
    )
  if (thread.status === 'waitingApproval' || thread.pendingApprovals > 0)
    return (
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
        <Icon name='approval' size={15} color={theme.warning} />
        <Txt variant='meta' weight='semibold' color={theme.warning}>
          <Trans>Needs approval</Trans>
        </Txt>
      </View>
    )
  if (thread.limit) {
    const resets = thread.limit.resetsAt ? untilTime(t, thread.limit.resetsAt, now) : null
    return (
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
        <Icon name='limit' size={14} color={theme.warning} />
        <Txt variant='meta' weight='semibold' color={theme.warning}>
          {resets ? t`Usage limit · ${resets}` : t`Usage limit`}
        </Txt>
      </View>
    )
  }
  if (thread.status === 'snoozed') {
    const until = thread.snoozedUntil ? untilTime(t, thread.snoozedUntil, now) : null
    return (
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
        <Icon name='snooze' size={15} color={theme.textSecondary} />
        <Txt variant='meta' tone='secondary'>
          {until ? t`Snoozed · ${until}` : t`Snoozed`}
        </Txt>
      </View>
    )
  }
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
      {thread.unread ? <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: theme.tint }} /> : null}
      <Txt variant='small' tone='secondary' style={{ fontVariant: ['tabular-nums'] }}>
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
      <Txt variant='small' color={color} style={{ fontVariant: ['tabular-nums'] }}>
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
      <Txt variant='small' tone='secondary' style={{ fontVariant: ['tabular-nums'] }}>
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
  const projectName = thread.scheduleId ? t`Automation run` : (project?.name ?? t`No project`)
  const actions = useRowAccessibilityActions(thread)
  const subagents = runningSubagents(thread)
  return (
    <SwipeRow thread={thread} primary={swipe}>
      <Pressable
        onPress={() => router.push({ pathname: '/thread/[threadId]', params: { threadId: thread.id } })}
        onLongPress={() =>
          showActions(thread.title, [
            thread.unread
              ? { label: t`Mark as read`, onPress: () => void markUnread(thread, false) }
              : { label: t`Mark as unread`, onPress: () => void markUnread(thread, true) }
          ])
        }
        accessibilityRole='button'
        accessibilityHint={t`Opens the thread`}
        {...actions}
        style={({ pressed }) => ({ backgroundColor: pressed ? theme.surfaceGroup : theme.background })}
      >
        <View style={{ paddingLeft: 17, paddingTop: 15, paddingBottom: 14, paddingRight: 18, gap: 5 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, opacity: faded ? 0.55 : 1 }}>
              <ProjectIcon project={project} size={14} />
              <Txt variant='meta' tone='secondary' numberOfLines={1} style={{ flexShrink: 1 }}>
                {environment ? `${projectName} · ${environment}` : projectName}
              </Txt>
              {thread.pinned ? <Icon name='pin' size={11} color={theme.textTertiary} /> : null}
            </View>
            <StatusLabel thread={thread} now={now} />
          </View>
          <View style={{ opacity: faded ? 0.55 : 1, gap: 4 }}>
            <Txt variant='rowTitle' weight='medium' numberOfLines={2}>
              {thread.title}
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
        onPress={() => router.push({ pathname: '/thread/[threadId]', params: { threadId: thread.id } })}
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
