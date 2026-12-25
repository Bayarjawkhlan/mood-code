import { useCallback } from 'react'

import { Alert, View } from 'react-native'

import { plural } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import type { WorktreeRef } from '@mood-code/protocol'
import * as Haptics from 'expo-haptics'

import { Button } from '@/components/button'
import { Icon } from '@/components/icon'
import { Txt } from '@/components/text'
import { SLOW_TIMEOUT_MS } from '@/connection/once'
import { request } from '@/connection/session'
import { Banner } from '@/features/bots/parts'
import { LookBody } from '@/features/looks/look-body'
import { useLook } from '@/features/looks/use-look'
import { confirmIdentity } from '@/features/security/confirm-identity'
import { reloadWorktrees } from '@/features/worktrees/actions'
import { useConnection } from '@/stores/connection'
import { HAIRLINE, RADIUS } from '@/theme/identity'
import { useTheme } from '@/theme/use-theme'

type Props = { worktree: WorktreeRef; hasBranch: boolean; onBack: () => void; onDone: (message: string) => void }

// `worktree` has to keep its identity while the question is the same.
export function RemoveStep({ worktree, hasBranch, onBack, onDone }: Props) {
  const theme = useTheme()
  const { t } = useLingui()
  const connected = useConnection((state) => state.status.kind === 'connected')
  const load = useCallback(
    async () => (await request({ type: 'previewWorktreeRemoval', worktree }, SLOW_TIMEOUT_MS)).look,
    [worktree]
  )
  const { look, error, isChanged, sending, ask, answer } = useLook(load, t`Could not remove the worktree`)

  const askAgain = (question: string) =>
    new Promise<boolean>((resolve) => {
      Alert.alert(
        t`Are you sure?`,
        question,
        [
          { text: t`Cancel`, style: 'cancel', onPress: () => resolve(false) },
          { text: t`Delete worktree`, style: 'destructive', onPress: () => resolve(true) }
        ],
        { cancelable: true, onDismiss: () => resolve(false) }
      )
    })

  const remove = async () => {
    if (!look) return
    let isBranchGone = false
    const isDone = await answer(async () => {
      if (look.confirm !== null && !(await askAgain(look.confirm))) return null
      if (look.losesWork && !(await confirmIdentity(t`Delete a worktree with unsaved work`))) return null
      const result = await request({ type: 'removeWorktree', worktree, lookId: look.id }, SLOW_TIMEOUT_MS)
      isBranchGone = result.branchDeleted
      return result.done ? { done: true } : { done: false, look: result.look }
    })
    void reloadWorktrees()
    if (!isDone) return
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
    onDone(isBranchGone ? t`Its branch is deleted too.` : hasBranch ? t`Its branch is kept.` : t`It was on no branch.`)
  }

  const loose = look?.loose
  const unnamed = loose ? loose.count - loose.named.length : 0
  return (
    <LookBody title={look?.title} error={error} isChanged={isChanged} sending={sending} onRetry={() => void ask()}>
      <View style={{ gap: 12 }}>
        {look?.lines.map((line, index) => (
          <View key={index} style={{ flexDirection: 'row', gap: 10 }}>
            <Icon
              name={look.losesWork ? 'warning' : 'info'}
              size={15}
              color={look.losesWork ? theme.warning : theme.textSecondary}
              style={{ marginTop: 3 }}
            />
            <Txt selectable style={{ flex: 1 }}>
              {line}
            </Txt>
          </View>
        ))}
      </View>
      {loose && loose.named.length > 0 ? (
        <View style={{ padding: 14, gap: 8, borderRadius: RADIUS, borderWidth: HAIRLINE, borderColor: theme.warning }}>
          <Txt variant='caption' color={theme.warning}>
            {t`What would be lost`}
          </Txt>
          {loose.named.map(({ commit, summary }) => (
            <Txt key={commit} variant='caption' selectable>
              <Txt variant='caption' mono tone='secondary'>
                {commit.slice(0, 7)}{' '}
              </Txt>
              {summary}
            </Txt>
          ))}
          {unnamed > 0 ? (
            <Txt variant='caption' tone='secondary'>
              {plural(unnamed, { one: 'and # more commit', other: 'and # more commits' })}
            </Txt>
          ) : null}
        </View>
      ) : null}
      {look?.losesWork ? <Banner icon='warning'>{t`This cannot be undone.`}</Banner> : null}
      <View style={{ gap: 10 }}>
        <Button
          label={t`Delete worktree`}
          kind='destructive'
          fill
          disabled={sending || !connected}
          onPress={() => void remove()}
        />
        <Button label={t`Keep it`} fill disabled={sending} onPress={onBack} />
      </View>
    </LookBody>
  )
}
