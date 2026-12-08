import { useEffect } from 'react'

import { View } from 'react-native'

import { type MenuAction, MenuView } from '@expo/ui/community/menu'
import { useLingui } from '@lingui/react/macro'
import type { ThreadSummary } from '@mood-code/protocol'
import { router } from 'expo-router'

import { GlassCircleFace } from '@/components/glass'
import { showToast } from '@/stores/alerts'
import { useConnection } from '@/stores/connection'
import { useGitStatus } from '@/stores/git'
import { useTheme } from '@/theme/use-theme'

import { confirmPush, loadGitStatus } from './actions'
import { changedCount, hasChanges } from './utils'

type Props = { thread: ThreadSummary; running: boolean }

export function GitMenu({ thread, running }: Props) {
  const theme = useTheme()
  const { t } = useLingui()
  const threadId = thread.id
  const connected = useConnection((state) => state.status.kind === 'connected')
  const status = useGitStatus(threadId)

  useEffect(() => {
    if (connected && !running) void loadGitStatus(threadId)
  }, [connected, running, threadId])

  const isRepo = status?.isRepo === true
  const blocked = running || !connected || !isRepo
  const changed = status ? changedCount(status) : 0
  const ahead = status?.ahead ?? 0
  const branch = status?.branch ?? t`Detached HEAD`

  const pullNumber = thread.pullRequest?.number ?? null
  let summary: string
  if (!status) summary = connected ? t`Reading git status…` : t`Waiting for the desktop…`
  else if (!status.isRepo) summary = t`Not a git repository`
  else if (status.upstream === null) summary = t`${branch} · ${changed} changed · not pushed yet`
  else summary = t`${branch} · ${changed} changed · ${ahead} ahead`

  const actions: MenuAction[] = [
    { id: 'summary', title: summary, image: 'arrow.triangle.branch', attributes: { disabled: true } },
    ...(running
      ? [
          {
            id: 'running',
            title: t`Commit and push after this turn`,
            image: 'hourglass' as const,
            attributes: { disabled: true }
          }
        ]
      : []),
    { id: 'commitPush', title: t`Commit & push`, image: 'arrow.up.circle', attributes: { disabled: blocked } },
    { id: 'createPr', title: t`Commit, push & PR`, image: 'arrow.triangle.pull', attributes: { disabled: blocked } },
    { id: 'review', title: t`Review changes`, image: 'text.magnifyingglass', attributes: { disabled: !isRepo } },
    ...(pullNumber !== null
      ? [{ id: 'pullRequest', title: t`View pull request #${pullNumber}`, image: 'safari' as const }]
      : []),
    {
      id: 'more',
      title: t`More`,
      image: 'ellipsis.circle',
      attributes: { disabled: !isRepo },
      subactions: [
        { id: 'commit', title: t`Commit only`, image: 'checkmark.circle', attributes: { disabled: blocked } },
        { id: 'push', title: t`Push only`, image: 'arrow.up', attributes: { disabled: blocked } },
        {
          id: 'branch',
          title: status?.worktree ? t`Switch branch · fixed in a worktree` : t`Switch branch`,
          image: 'arrow.triangle.branch',
          attributes: { disabled: blocked || status?.worktree === true }
        }
      ]
    }
  ]

  const openCommit = (plan: 'commit' | 'commitPush' | 'createPr') =>
    router.push({ pathname: '/thread/[threadId]/commit', params: { threadId, plan } })

  const run = (id: string) => {
    if (!status) return
    switch (id) {
      case 'commitPush':
      case 'createPr':
        if (hasChanges(status)) openCommit(id)
        else confirmPush(threadId, status, id === 'createPr')
        return
      case 'commit':
        if (hasChanges(status)) openCommit('commit')
        else showToast('success', t`Nothing to commit`, t`The working tree is clean.`)
        return
      case 'push':
        confirmPush(threadId, status, false)
        return
      case 'review':
        router.push({ pathname: '/thread/[threadId]/changes', params: { threadId } })
        return
      case 'branch':
        router.push({ pathname: '/thread/[threadId]/branches', params: { threadId } })
        return
      case 'pullRequest':
        if (thread.pullRequest) {
          const { repo, number } = thread.pullRequest
          router.push({ pathname: '/pull', params: { repo, number: String(number) } })
        }
        return
    }
  }

  return (
    <MenuView
      title={t`Git`}
      actions={actions}
      colorScheme={theme.scheme}
      onOpenMenu={() => void loadGitStatus(threadId)}
      onPressAction={({ nativeEvent }) => run(nativeEvent.event)}
    >
      <View accessible accessibilityRole='button' accessibilityLabel={t`Git`} accessibilityValue={{ text: summary }}>
        <GlassCircleFace icon='branch' />
      </View>
    </MenuView>
  )
}
