import { useCallback, useState } from 'react'

import { Alert, View } from 'react-native'

import { plural } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import * as Haptics from 'expo-haptics'

import { Button } from '@/components/button'
import { GroupCard } from '@/components/grouped'
import { Txt } from '@/components/text'
import { SLOW_TIMEOUT_MS, requestOnce } from '@/connection/once'
import { request } from '@/connection/session'
import { Banner } from '@/features/bots/parts'
import { Setting, SwitchValue } from '@/features/jobs/form-parts'
import { LookBody } from '@/features/looks/look-body'
import { useLook } from '@/features/looks/use-look'
import { confirmIdentity } from '@/features/security/confirm-identity'
import { reloadWorktrees } from '@/features/worktrees/actions'
import { useConnection } from '@/stores/connection'

type Props = { threadId: string; onBack: () => void; onDone: (message: string) => void }

export function MergeStep({ threadId, onBack, onDone }: Props) {
  const { t } = useLingui()
  const connected = useConnection((state) => state.status.kind === 'connected')
  const [squash, setSquash] = useState(false)
  const [wantsRemoval, setWantsRemoval] = useState(true)
  const [wantsBranchGone, setWantsBranchGone] = useState(false)
  const load = useCallback(
    async () => (await request({ type: 'previewWorktreeMerge', threadId }, SLOW_TIMEOUT_MS)).look,
    [threadId]
  )
  const { look, error, isChanged, sending, ask, answer } = useLook(load, t`Could not merge the worktree`)

  const removeBlocked = look?.removeBlocked
  const removeWorktree = wantsRemoval && removeBlocked === undefined
  const deleteBranch = wantsBranchGone && removeWorktree
  const branch = look?.branch ?? ''
  const base = look?.base ?? ''

  const merge = async () => {
    if (!look) return
    let note: string | null = null
    let removed = false
    let isBranchGone = false
    const isDone = await answer(async () => {
      if (!(await confirmIdentity(t`Merge ${branch} into ${base}`))) return null
      const result = await requestOnce({
        type: 'mergeWorktree',
        threadId,
        lookId: look.id,
        squash,
        removeWorktree,
        deleteBranch
      })
      note = result.problem
      removed = result.removed
      isBranchGone = result.branchDeleted ?? false
      return result.done ? { done: true } : { done: false, look: result.look }
    })
    void reloadWorktrees()
    if (!isDone) return
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
    if (note !== null) Alert.alert(t`Merged into ${base}`, note)
    onDone(
      isBranchGone
        ? t`The worktree and its branch are deleted.`
        : removed
          ? t`The worktree is deleted, its branch is kept.`
          : t`The worktree and its branch stay.`
    )
  }

  return (
    <LookBody title={look?.title} error={error} isChanged={isChanged} sending={sending} onRetry={() => void ask()}>
      <View style={{ gap: 6 }}>
        <Txt selectable showsHidden>
          {look?.text}
        </Txt>
        {look && look.commits !== null ? (
          <Txt variant='meta' tone='secondary'>
            {plural(look.commits, { one: '# commit', other: '# commits' })}
          </Txt>
        ) : null}
      </View>
      <GroupCard style={{ marginHorizontal: 0 }}>
        <Setting
          label={t`As one commit`}
          hint={squash ? look?.squashTitle : t`Off: every commit is kept.`}
          wrap={false}
          separator
          trailing={<SwitchValue label={t`As one commit`} value={squash} onValueChange={setSquash} />}
        />
        <Setting
          label={t`Delete the worktree`}
          hint={removeBlocked ?? look?.afterwards}
          wrap={false}
          separator
          trailing={
            <SwitchValue
              label={t`Delete the worktree`}
              value={removeWorktree}
              disabled={removeBlocked !== undefined}
              onValueChange={setWantsRemoval}
            />
          }
        />
        <Setting
          label={t`Delete the branch`}
          hint={removeWorktree ? undefined : t`The worktree has it checked out, so both go together.`}
          wrap={false}
          trailing={
            <SwitchValue
              label={t`Delete the branch`}
              value={deleteBranch}
              disabled={!removeWorktree}
              onValueChange={setWantsBranchGone}
            />
          }
        />
      </GroupCard>
      {removeWorktree && look && look.ignoredText !== null ? <Banner icon='warning'>{look.ignoredText}</Banner> : null}
      <View style={{ gap: 10 }}>
        <Button
          label={t`Merge into ${base}`}
          kind='primary'
          fill
          disabled={sending || !connected}
          onPress={() => void merge()}
        />
        <Button label={t`Not now`} fill disabled={sending} onPress={onBack} />
      </View>
    </LookBody>
  )
}
