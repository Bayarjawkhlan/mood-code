import { useCallback } from 'react'

import { ScrollView, View } from 'react-native'

import { plural } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import * as Haptics from 'expo-haptics'
import { router, useLocalSearchParams } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { Button } from '@/components/button'
import { Txt } from '@/components/text'
import { request } from '@/connection/session'
import { refreshThreads } from '@/connection/sync'
import { Banner } from '@/features/bots/parts'
import { CancelHeader } from '@/features/jobs/sheet'
import { LookBody } from '@/features/looks/look-body'
import { useLook } from '@/features/looks/use-look'
import { confirmIdentity } from '@/features/security/confirm-identity'
import { useConnection } from '@/stores/connection'

export default function RemoveProjectSheet() {
  const { t } = useLingui()
  const insets = useSafeAreaInsets()
  const { projectId } = useLocalSearchParams<{ projectId: string }>()
  const connected = useConnection((state) => state.status.kind === 'connected')
  const load = useCallback(async () => (await request({ type: 'previewProjectRemoval', projectId })).look, [projectId])
  const { look, error, isChanged, sending, ask, answer } = useLook(load, t`Could not remove the project`)

  const remove = async () => {
    if (!look) return
    const isDone = await answer(async () => {
      if (!(await confirmIdentity(t`Remove the project and its threads`))) return null
      const { done, look: next } = await request({ type: 'removeProject', projectId, lookId: look.id })
      return done ? { done } : { done, look: next }
    })
    if (!isDone) return
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
    void refreshThreads().catch(() => undefined)
    router.dismissTo('/threads')
  }

  return (
    <ScrollView contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}>
      <CancelHeader title={t`Remove project`} />
      <LookBody title={look?.title} error={error} isChanged={isChanged} sending={sending} onRetry={() => void ask()}>
        <Txt showsHidden>{look?.text}</Txt>
        {look && look.running > 0 ? (
          <Banner icon='warning'>
            {plural(look.running, {
              one: '# of its threads is working now and will be stopped.',
              other: '# of its threads are working now and will be stopped.'
            })}
          </Banner>
        ) : null}
        <View style={{ gap: 10 }}>
          <Button
            label={t`Remove from the list`}
            kind='destructive'
            fill
            disabled={sending || !connected}
            onPress={() => void remove()}
          />
          <Button label={t`Keep it`} fill disabled={sending} onPress={() => router.back()} />
        </View>
      </LookBody>
    </ScrollView>
  )
}
