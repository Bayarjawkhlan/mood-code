import { memo, useRef } from 'react'

import { Pressable, View } from 'react-native'

import { Trans, useLingui } from '@lingui/react/macro'
import type { ProjectView, PullRequestView, ThreadSummary } from '@mood-code/protocol'
import { router } from 'expo-router'
import ReanimatedSwipeable, { type SwipeableMethods } from 'react-native-gesture-handler/ReanimatedSwipeable'

import { Icon, type IconName } from '@/components/icon'
import { ProjectIcon } from '@/components/project-icon'
import { ProviderMark } from '@/components/provider-mark'
import { Spinner } from '@/components/spinner'
import { Txt } from '@/components/text'
import { chooseSnooze, settle, wake } from '@/features/threads/thread-actions'
import { relativeTime, untilTime } from '@/lib/time'
import { useTheme } from '@/theme/use-theme'

type SwipeAction = { label: string; icon: IconName; color: string; onPress: () => void }

function SwipeActions({ actions, close }: { actions: SwipeAction[]; close: () => void }) {
  return (
    <View style={{ flexDirection: 'row' }}>
      {actions.map((action) => (
        <Pressable
          key={action.label}
          accessibilityRole='button'
          accessibilityLabel={action.label}
          onPress={() => {
            close()
            action.onPress()
          }}
          style={({ pressed }) => ({
            width: 82,
            backgroundColor: action.color,
            alignItems: 'center',
            justifyContent: 'center',
            gap: 4,
            opacity: pressed ? 0.8 : 1
          })}
        >
          <Icon name={action.icon} size={20} color='#FFFFFF' />
          <Txt variant='caption' weight='semibold' color='#FFFFFF'>
            {action.label}
          </Txt>
        </Pressable>
      ))}
    </View>
  )
}

function useSwipeActions(thread: ThreadSummary): SwipeAction[] {
  const theme = useTheme()
  const { t } = useLingui()
  if (thread.status === 'settled' || thread.settledAt !== null)
    return [{ label: t`Restore`, icon: 'arrowUp', color: theme.tint, onPress: () => void settle(thread, false) }]
  const snooze: SwipeAction =
    thread.status === 'snoozed'
      ? { label: t`Wake`, icon: 'refresh', color: '#7A6FE0', onPress: () => void wake(thread) }
      : { label: t`Snooze`, icon: 'snooze', color: '#7A6FE0', onPress: () => void chooseSnooze(thread) }
  return [
    snooze,
    { label: t`Settle`, icon: 'checkCircle', color: theme.success, onPress: () => void settle(thread, true) }
  ]
}

function Swipe({ thread, children }: { thread: ThreadSummary; children: React.ReactNode }) {
  const ref = useRef<SwipeableMethods>(null)
  const actions = useSwipeActions(thread)
  const theme = useTheme()
  return (
    <ReanimatedSwipeable
      ref={ref}
      friction={1.6}
      rightThreshold={40}
      overshootRight={false}
      childrenContainerStyle={{ backgroundColor: theme.background }}
      renderRightActions={() => <SwipeActions actions={actions} close={() => ref.current?.close()} />}
    >
      {children}
    </ReanimatedSwipeable>
  )
}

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

type RowProps = { thread: ThreadSummary; project: ProjectView | undefined; environment?: string; now: number }

export const ThreadRow = memo(function ThreadRow({ thread, project, environment, now }: RowProps) {
  const theme = useTheme()
  const { t } = useLingui()
  const faded = thread.status === 'running'
  const queued = thread.queued
  const preview = thread.preview || ' '
  const projectName = project?.name ?? t`No project`
  return (
    <Swipe thread={thread}>
      <Pressable
        onPress={() => router.push({ pathname: '/thread/[threadId]', params: { threadId: thread.id } })}
        accessibilityRole='button'
        accessibilityHint={t`Opens the thread`}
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
              {thread.pullRequest ? <PullRequestBadge pullRequest={thread.pullRequest} /> : null}
              <ProviderMark agent={thread.agent} />
            </View>
          </View>
        </View>
      </Pressable>
      <View style={{ height: 0.5, backgroundColor: theme.separator, marginLeft: 17 }} />
    </Swipe>
  )
})

export const SettledRow = memo(function SettledRow({ thread, project, now }: RowProps) {
  const theme = useTheme()
  const { t } = useLingui()
  return (
    <Swipe thread={thread}>
      <Pressable
        onPress={() => router.push({ pathname: '/thread/[threadId]', params: { threadId: thread.id } })}
        accessibilityRole='button'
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
    </Swipe>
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
