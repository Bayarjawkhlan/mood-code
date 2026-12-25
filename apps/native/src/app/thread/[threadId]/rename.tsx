import { useLingui } from '@lingui/react/macro'
import { MAX_THREAD_TITLE_CHARS } from '@mood-code/protocol'
import { useLocalSearchParams } from 'expo-router'

import { TextSheet } from '@/components/text-sheet'
import { renameThread } from '@/features/threads/thread-actions'
import { useConnection } from '@/stores/connection'
import { useThread } from '@/stores/threads'

export default function RenameThreadSheet() {
  const { t } = useLingui()
  const { threadId } = useLocalSearchParams<{ threadId: string }>()
  const connected = useConnection((state) => state.status.kind === 'connected')
  const thread = useThread(threadId)

  return (
    <TextSheet
      title={t`Rename thread`}
      initial={thread?.title.slice(0, MAX_THREAD_TITLE_CHARS) ?? ''}
      inputLabel={t`Thread title`}
      placeholder={t`Thread title`}
      maxLength={MAX_THREAD_TITLE_CHARS}
      singleLine
      saveLabel={t`Rename`}
      disabled={!connected || !thread}
      onSave={(title) => renameThread(threadId, title)}
    />
  )
}
