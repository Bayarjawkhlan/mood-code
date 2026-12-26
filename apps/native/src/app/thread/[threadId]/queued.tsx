import { useState } from 'react'

import { useLingui } from '@lingui/react/macro'
import { useLocalSearchParams } from 'expo-router'

import { TextSheet } from '@/components/text-sheet'
import { changeQueue } from '@/features/chat/queue-actions'
import { useComposer } from '@/stores/composer'
import { useConnection } from '@/stores/connection'

export default function QueuedPromptSheet() {
  const { t } = useLingui()
  const { threadId, queuedId } = useLocalSearchParams<{ threadId: string; queuedId: string }>()
  const connected = useConnection((state) => state.status.kind === 'connected')
  const [initial] = useState(
    () => useComposer.getState().queues[threadId]?.find((item) => item.id === queuedId)?.text ?? ''
  )

  return (
    <TextSheet
      title={t`Queued message`}
      initial={initial}
      inputLabel={t`Queued message`}
      saveLabel={t`Save`}
      disabled={!connected}
      onSave={(text) => changeQueue({ type: 'editQueued', threadId, queuedId, text })}
    />
  )
}
