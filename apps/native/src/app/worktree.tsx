import { useMemo, useState } from 'react'

import { Pressable, ScrollView, View } from 'react-native'

import { plural } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import type { WorktreeRef, WorktreeThreadView } from '@mood-code/protocol'
import { router, useLocalSearchParams } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { Button } from '@/components/button'
import { GlassCircle } from '@/components/glass'
import { GroupCard } from '@/components/grouped'
import { Icon } from '@/components/icon'
import { SheetHeader } from '@/components/sheet-header'
import { StateView } from '@/components/state-view'
import { StatusRing } from '@/components/status-ring'
import { Txt } from '@/components/text'
import { Banner, Fact } from '@/features/bots/parts'
import { bringBack, keepWorktree, mergeIntoParent } from '@/features/worktrees/actions'
import { MergeStep } from '@/features/worktrees/merge-step'
import { RemoveStep } from '@/features/worktrees/remove-step'
import { keeperOf, standingOf, worktreeOf } from '@/features/worktrees/utils'
import { useWorktreeList } from '@/features/worktrees/worktree-list'
import { openThread } from '@/lib/open-thread'
import { formatSize } from '@/lib/size'
import { useBusy } from '@/lib/use-busy'
import { showToast } from '@/stores/alerts'
import { useConnection } from '@/stores/connection'
import { useProject, useThread } from '@/stores/threads'
import { EVERY_PROJECT, useWorktrees, worktreeKey } from '@/stores/worktrees'
import { useTheme } from '@/theme/use-theme'

type Step = 'detail' | 'remove' | 'merge'
type Params = { threadId?: string; projectId?: string; worktreeId?: string }

function ThreadLine({ thread, separator }: { thread: WorktreeThreadView; separator: boolean }) {
  const theme = useTheme()
  const { t } = useLingui()
  return (
    <Pressable
      onPress={() => openThread(thread.threadId)}
      accessibilityRole='button'
      accessibilityHint={t`Opens the thread`}
      style={({ pressed }) => ({ backgroundColor: pressed ? theme.selected : 'transparent' })}
    >
      <View
        style={{
          minHeight: 48,
          paddingHorizontal: 14,
          paddingVertical: 10,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 12
        }}
      >
        <StatusRing state={thread.running ? 'working' : thread.settled ? 'read' : 'idle'} size={14} />
        <Txt variant='meta' numberOfLines={2} style={{ flex: 1 }}>
          {thread.title}
        </Txt>
        <Icon name='chevronRight' size={13} color={theme.chevron} weight='semibold' />
      </View>
      {separator ? <View style={{ height: 0.5, backgroundColor: theme.separator, marginLeft: 40 }} /> : null}
    </Pressable>
  )
}

export default function WorktreeSheet() {
  const { t, i18n } = useLingui()
  const insets = useSafeAreaInsets()
  const { threadId, projectId: givenProject, worktreeId } = useLocalSearchParams<Params>()
  const connected = useConnection((state) => state.status.kind === 'connected')
  const thread = useThread(threadId)
  const projectId = givenProject ?? thread?.projectId ?? null
  const project = useProject(projectId)
  const { error, load } = useWorktreeList(projectId ?? EVERY_PROJECT)
  const listed = useWorktrees((state) => state.lists[projectId ?? EVERY_PROJECT])
  const sizes = useWorktrees((state) => state.sizes)
  const [step, setStep] = useState<Step>('detail')
  const [busy, run] = useBusy()

  const ref = useMemo<WorktreeRef | null>(
    () =>
      threadId !== undefined
        ? { type: 'thread', threadId }
        : projectId !== null && worktreeId !== undefined
          ? { type: 'listed', projectId, worktreeId }
          : null,
    [projectId, threadId, worktreeId]
  )
  const worktree = ref && listed ? worktreeOf(listed.worktrees, ref) : undefined
  const standing = thread ? standingOf(thread) : null
  const branch = worktree?.branch ?? thread?.worktree?.branch ?? null
  const base = worktree?.base ?? thread?.worktree?.base ?? null

  const close = (title: string) => (message: string) => {
    router.back()
    showToast('success', title, message)
  }

  const header = (
    <SheetHeader
      title={step === 'merge' ? t`Merge` : step === 'remove' ? t`Delete worktree` : t`Worktree`}
      left={
        step === 'detail' ? (
          <GlassCircle icon='close' label={t`Close`} onPress={() => router.back()} />
        ) : (
          <GlassCircle icon='chevronLeft' label={t`Back`} onPress={() => setStep('detail')} />
        )
      }
    />
  )

  const mergeThreadId = worktree?.mergeThreadId ?? null
  if (step === 'remove' && ref)
    return (
      <ScrollView key={step} contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}>
        {header}
        <RemoveStep
          worktree={ref}
          hasBranch={branch !== null}
          onBack={() => setStep('detail')}
          onDone={close(t`Worktree deleted`)}
        />
      </ScrollView>
    )
  if (step === 'merge' && mergeThreadId !== null)
    return (
      <ScrollView key={step} contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}>
        {header}
        <MergeStep
          threadId={mergeThreadId}
          onBack={() => setStep('detail')}
          onDone={close(t`Merged into ${base ?? ''}`)}
        />
      </ScrollView>
    )

  if (standing === 'planned' || standing === 'removed')
    return (
      <View style={{ flex: 1 }}>
        {header}
        <View style={{ padding: 20, gap: 16 }}>
          {branch === null ? null : (
            <Txt variant='stateTitle' mono selectable>
              {branch}
            </Txt>
          )}
          <Txt tone='secondary'>
            {standing === 'planned'
              ? t`The worktree is made when the first message is sent.`
              : t`The worktree was removed and its branch is kept. It also comes back by itself when you go on with the thread.`}
          </Txt>
          {standing === 'removed' && threadId !== undefined ? (
            <Button
              label={t`Bring back`}
              kind='primary'
              fill
              disabled={busy || !connected}
              onPress={() =>
                run(async () => {
                  if (await bringBack(threadId)) router.back()
                })
              }
            />
          ) : null}
        </View>
      </View>
    )

  if (!worktree)
    return (
      <View style={{ flex: 1 }}>
        {header}
        {listed ? (
          <StateView title={t`This worktree is gone`} message={t`It was removed or its thread works elsewhere now.`} />
        ) : error === null ? (
          <StateView loading message={t`Looking at the worktree…`} />
        ) : (
          <StateView
            title={t`Could not read the worktree`}
            message={error}
            action={{ label: t`Try again`, onPress: () => void load() }}
          />
        )}
      </View>
    )

  const size = sizes[worktreeKey(worktree)]
  const { uncommitted, unpushed, ignored, folder, threads, blocked, state, kept, missing, unreadable } = worktree
  const keeper = threadId === undefined ? keeperOf(worktree) : ref
  const parentThreadId = standing === 'intoParent' ? threadId : undefined
  const waiting = thread?.worktree?.unmergedFiles ?? 0
  const work = [
    uncommitted > 0 ? plural(uncommitted, { one: '# file not committed', other: '# files not committed' }) : null,
    unpushed > 0 ? plural(unpushed, { one: '# commit not pushed', other: '# commits not pushed' }) : null,
    ignored.count > 0 ? plural(ignored.count, { one: '# ignored file', other: '# ignored files' }) : null
  ].filter((line) => line !== null)
  // No count speaks of commits on no branch, so only a merged branch proves that nothing would be lost.
  const isSafe = work.length === 0 && worktree.merged && branch !== null && !unreadable && !missing

  return (
    <ScrollView contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}>
      {header}
      <View style={{ paddingHorizontal: 20, gap: 16 }}>
        <View style={{ gap: 4 }}>
          <Txt variant='stateTitle' mono selectable>
            {branch ?? t`On no branch`}
          </Txt>
          <Txt variant='meta' tone='secondary'>
            {[base === null ? null : t`from ${base}`, project?.name].filter(Boolean).join(' · ')}
          </Txt>
        </View>
        {missing ? <Banner icon='warning'>{t`Its folder is gone.`}</Banner> : null}
        {unreadable ? <Banner icon='warning'>{t`Git could not read it, so what is in it is not known.`}</Banner> : null}
        {state.length > 0 ? <Fact label={t`Where it stands`}>{state.join(' · ')}</Fact> : null}
        {work.length > 0 || isSafe ? (
          <Fact label={t`Only here`}>{isSafe ? t`Nothing that would be lost` : work.join(' · ')}</Fact>
        ) : null}
        <View style={{ flexDirection: 'row', gap: 16 }}>
          <View style={{ flex: 1 }}>
            <Fact label={t`Folder`}>{folder}</Fact>
          </View>
          <Fact label={t`Size`}>{size === undefined ? t`measuring…` : formatSize(size, i18n.locale)}</Fact>
        </View>
        {blocked === null ? null : <Banner icon='info'>{blocked}</Banner>}
      </View>
      {threads.length > 0 ? (
        <GroupCard style={{ marginTop: 20 }}>
          {threads.map((one, index) => (
            <ThreadLine key={one.threadId} thread={one} separator={index < threads.length - 1} />
          ))}
        </GroupCard>
      ) : null}
      <View style={{ paddingHorizontal: 20, paddingTop: 24, gap: 10 }}>
        {parentThreadId === undefined ? null : (
          <Button
            label={waiting > 0 ? t`Merge into parent (${waiting})` : t`Merge into parent`}
            kind='primary'
            fill
            disabled={busy || !connected}
            onPress={() =>
              run(async () => {
                if (await mergeIntoParent(parentThreadId)) router.back()
              })
            }
          />
        )}
        {mergeThreadId === null ? null : (
          <Button
            label={base === null ? t`Merge` : t`Merge into ${base}`}
            kind={parentThreadId === undefined ? 'primary' : 'secondary'}
            fill
            disabled={busy || !connected}
            onPress={() => setStep('merge')}
          />
        )}
        {keeper === null ? null : (
          <Button
            label={kept ? t`Let it be cleaned up` : t`Keep it from being cleaned up`}
            fill
            disabled={busy || !connected}
            onPress={() => run(() => keepWorktree(keeper, !kept))}
          />
        )}
        {blocked === null ? (
          <Button
            label={t`Delete worktree`}
            kind='destructive'
            fill
            disabled={busy || !connected}
            onPress={() => setStep('remove')}
          />
        ) : null}
      </View>
    </ScrollView>
  )
}
