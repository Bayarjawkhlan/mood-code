import { useCallback, useEffect, useState } from 'react'

import { Pressable, View } from 'react-native'

import { plural } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { CAPABILITY_WORKTREES, type RemovedWorktreeView, type WorktreeView } from '@mood-code/protocol'
import { router } from 'expo-router'

import { Button } from '@/components/button'
import { GroupCard, SectionHeader } from '@/components/grouped'
import { StateView } from '@/components/state-view'
import { Txt } from '@/components/text'
import { errorMessage } from '@/connection/session'
import { bringBack, loadWorktrees } from '@/features/worktrees/actions'
import { groupByProject } from '@/features/worktrees/utils'
import { WorktreeRow } from '@/features/worktrees/worktree-row'
import { openThread } from '@/lib/open-thread'
import { formatSize } from '@/lib/size'
import { useBusy } from '@/lib/use-busy'
import { useCapability, useConnection } from '@/stores/connection'
import { useThreads } from '@/stores/threads'
import { EVERY_PROJECT, useWorktrees, worktreeKey } from '@/stores/worktrees'
import { useTheme } from '@/theme/use-theme'

function openWorktree({ projectId, id }: WorktreeView) {
  router.push({ pathname: '/worktree', params: { projectId, worktreeId: id } })
}

function RemovedRow({ removed, separator }: { removed: RemovedWorktreeView; separator: boolean }) {
  const theme = useTheme()
  const { t } = useLingui()
  const connected = useConnection((state) => state.status.kind === 'connected')
  const [busy, run] = useBusy()
  const thread = removed.threads[0]
  const title = thread?.title
  const { base } = removed
  return (
    <>
      <View
        style={{
          minHeight: 62,
          paddingLeft: 14,
          paddingRight: 10,
          paddingVertical: 8,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 12
        }}
      >
        <Pressable
          onPress={thread ? () => openThread(thread.threadId) : undefined}
          disabled={!thread}
          accessibilityRole='button'
          accessibilityHint={t`Opens the thread`}
          style={({ pressed }) => ({
            flex: 1,
            gap: 2,
            minHeight: 44,
            justifyContent: 'center',
            opacity: pressed ? 0.6 : 1
          })}
        >
          <Txt variant='meta' mono weight='medium' numberOfLines={2}>
            {removed.branch}
          </Txt>
          <Txt variant='caption' tone='secondary' numberOfLines={2}>
            {[t`from ${base}`, title].filter(Boolean).join(' · ')}
          </Txt>
        </Pressable>
        {thread ? (
          <View style={{ height: 44 }}>
            <Button
              label={t`Bring back`}
              fill
              disabled={busy || !connected}
              onPress={() => run(() => bringBack(thread.threadId))}
            />
          </View>
        ) : null}
      </View>
      {separator ? <View style={{ height: 0.5, backgroundColor: theme.separator, marginLeft: 14 }} /> : null}
    </>
  )
}

export function useWorktreeList(scope: string) {
  const connected = useConnection((state) => state.status.kind === 'connected')
  const supported = useCapability(CAPABILITY_WORKTREES)
  const [error, setError] = useState<string | null>(null)
  const load = useCallback(
    () =>
      loadWorktrees(scope).then(
        () => setError(null),
        (failure: unknown) => setError(errorMessage(failure))
      ),
    [scope]
  )
  useEffect(() => {
    if (connected && supported) void load()
  }, [connected, load, supported])
  return { error, load, supported }
}

type Props = { scope: string; error: string | null; onRetry: () => void }

export function WorktreeList({ scope, error, onRetry }: Props) {
  const { t, i18n } = useLingui()
  const listed = useWorktrees((state) => state.lists[scope])
  const sizes = useWorktrees((state) => state.sizes)
  const projects = useThreads((state) => state.projects)

  if (!listed)
    return (
      <View style={{ height: 420 }}>
        {error === null ? (
          <StateView loading message={t`Looking for worktrees…`} />
        ) : (
          <StateView
            title={t`Could not list the worktrees`}
            message={error}
            action={{ label: t`Try again`, onPress: onRetry }}
          />
        )}
      </View>
    )

  const { worktrees, removed, hasSizes } = listed
  if (worktrees.length === 0 && removed.length === 0)
    return (
      <View style={{ height: 420 }}>
        <StateView
          title={t`No worktrees`}
          message={t`A thread that starts in a new worktree works on its own branch, in its own copy of the project.`}
        />
      </View>
    )

  const total = worktrees.reduce((sum, worktree) => sum + (sizes[worktreeKey(worktree)] ?? 0), 0)
  const totalSize = formatSize(total, i18n.locale)
  const count = plural(worktrees.length, { one: '# worktree', other: '# worktrees' })
  const nameOf = (projectId: string) => projects.find((project) => project.id === projectId)?.name ?? t`Other project`
  return (
    <>
      <Txt variant='meta' tone='secondary' style={{ paddingHorizontal: 23, paddingTop: 12 }}>
        {worktrees.length === 0 ? count : hasSizes ? `${count} · ${totalSize}` : t`${count} · measuring…`}
      </Txt>
      {error === null ? null : (
        <Txt variant='caption' tone='danger' style={{ paddingHorizontal: 23, paddingTop: 8 }}>
          {error}
        </Txt>
      )}
      {groupByProject(worktrees).map((group) => (
        <View key={group.projectId}>
          {scope === EVERY_PROJECT ? (
            <SectionHeader title={nameOf(group.projectId)} />
          ) : (
            <View style={{ height: 14 }} />
          )}
          <GroupCard>
            {group.worktrees.map((worktree, index) => (
              <WorktreeRow
                key={worktreeKey(worktree)}
                worktree={worktree}
                separator={index < group.worktrees.length - 1}
                onOpen={openWorktree}
              />
            ))}
          </GroupCard>
        </View>
      ))}
      {removed.length > 0 ? (
        <>
          <SectionHeader title={t`Removed lately`} />
          <GroupCard>
            {removed.map((one, index) => (
              <RemovedRow
                key={`${one.projectId} ${one.branch} ${one.threads[0]?.threadId ?? index}`}
                removed={one}
                separator={index < removed.length - 1}
              />
            ))}
          </GroupCard>
          <Txt variant='caption' tone='secondary' style={{ paddingHorizontal: 23, paddingTop: 8 }}>
            {t`Their branches are kept. A thread you go on with gets its worktree again by itself.`}
          </Txt>
        </>
      ) : null}
    </>
  )
}
