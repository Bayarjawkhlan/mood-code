import { View } from 'react-native'

import { type MenuAction, MenuView } from '@expo/ui/community/menu'
import { plural } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import {
  CAPABILITY_JOBS,
  CAPABILITY_SIMULATORS,
  CAPABILITY_WORKTREES,
  type ThreadSummary,
  type ThreadWorktreeView
} from '@mood-code/protocol'
import { router } from 'expo-router'

import { GlassCircleFace } from '@/components/glass'
import { chatTitle } from '@/features/bots/labels'
import { makeJobOfThread } from '@/features/jobs/actions'
import { canMakeJob } from '@/features/jobs/board'
import { openSimulatorOf } from '@/features/simulators/actions'
import { fork, openRename, pin, settle } from '@/features/threads/thread-actions'
import { rowAllows } from '@/features/threads/utils'
import { openJob, openThread } from '@/lib/open-thread'
import { useCapability, useConnection, useKnownCapability } from '@/stores/connection'
import { useJobOfThread } from '@/stores/jobs'
import { isOnBotPage } from '@/stores/threads'
import { useTheme } from '@/theme/use-theme'

type Props = { thread: ThreadSummary; onTerminals: (() => void) | null }

export function ThreadMenu({ thread, onTerminals }: Props) {
  const theme = useTheme()
  const { t } = useLingui()
  const connected = useConnection((state) => state.status.kind === 'connected')
  const allowed = thread.bot?.role === 'look' ? undefined : thread.actions
  const isSettled = thread.settledAt !== null
  // Other threads settle from their row in the thread list, which a bot's chat is not in.
  const canSettle = isOnBotPage(thread) && rowAllows(thread).settle
  const hasJobs = useKnownCapability(CAPABILITY_JOBS)
  const job = useJobOfThread(thread.id)
  const hasWorktrees = useCapability(CAPABILITY_WORKTREES)
  const hasSimulators = useCapability(CAPABILITY_SIMULATORS)
  const { worktree } = thread
  const attributes = { disabled: !connected }

  const worktreeLine = ({ branch, state, unmergedFiles = 0 }: ThreadWorktreeView) => {
    if (state === 'planned') return t`Worktree, made with the first message`
    if (state === 'removed') return t`Worktree ${branch}, removed`
    if (unmergedFiles === 0) return t`Worktree ${branch}`
    return t`Worktree ${branch}, ${plural(unmergedFiles, { one: '# file not merged', other: '# files not merged' })}`
  }

  const actions: MenuAction[] = [
    ...(hasWorktrees && worktree
      ? [{ id: 'worktree', title: worktreeLine(worktree), image: 'arrow.triangle.branch' as const }]
      : []),
    ...(onTerminals ? [{ id: 'terminals', title: t`Terminals`, image: 'apple.terminal' as const }] : []),
    ...(hasSimulators ? [{ id: 'simulator', title: t`Open simulator`, image: 'iphone' as const, attributes }] : []),
    ...(allowed?.rename ? [{ id: 'rename', title: t`Rename`, image: 'pencil' as const, attributes }] : []),
    ...(allowed?.pin
      ? [
          {
            id: 'pin',
            title: thread.pinned ? t`Unpin` : t`Pin`,
            image: thread.pinned ? ('pin.slash' as const) : ('pin' as const),
            attributes
          }
        ]
      : []),
    ...(allowed?.fork ? [{ id: 'fork', title: t`Fork thread`, image: 'arrow.branch' as const, attributes }] : []),
    ...(job
      ? [{ id: 'openJob', title: t`Open its job`, image: 'rectangle.split.3x1' as const }]
      : hasJobs && canMakeJob(thread)
        ? [{ id: 'makeJob', title: t`Make a job`, image: 'rectangle.split.3x1' as const, attributes }]
        : []),
    ...(canSettle
      ? [
          {
            id: 'settle',
            title: isSettled ? t`Restore` : t`Settle`,
            image: isSettled ? ('arrow.uturn.backward' as const) : ('checkmark' as const),
            attributes
          }
        ]
      : [])
  ]
  if (actions.length === 0) return null

  const run = (id: string) => {
    if (id === 'terminals') onTerminals?.()
    if (id === 'simulator') void openSimulatorOf(thread.id)
    if (id === 'worktree') router.push({ pathname: '/worktree', params: { threadId: thread.id } })
    if (id === 'rename') openRename(thread.id)
    if (id === 'pin') void pin(thread, !thread.pinned)
    if (id === 'fork') void fork(thread, null, openThread)
    if (id === 'openJob' && job) openJob(job.id)
    if (id === 'makeJob') void makeJobOfThread(thread.id)
    if (id === 'settle') void settle(thread, !isSettled)
  }

  return (
    <MenuView
      title={chatTitle(t, thread)}
      actions={actions}
      colorScheme={theme.scheme}
      onPressAction={({ nativeEvent }) => run(nativeEvent.event)}
    >
      <View accessible accessibilityRole='button' accessibilityLabel={t`Thread actions`}>
        <GlassCircleFace icon='ellipsis' />
      </View>
    </MenuView>
  )
}
