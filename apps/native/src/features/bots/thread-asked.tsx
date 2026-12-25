import { AskedLine } from '@/features/bots/asked-line'
import { askedFor } from '@/features/bots/utils'
import { useChoice } from '@/stores/composer'
import { useThread } from '@/stores/threads'
import { useTranscript } from '@/stores/transcripts'

export function ThreadAsked({ threadId }: { threadId: string }) {
  const thread = useThread(threadId)
  const { items } = useTranscript(threadId)
  const access = useChoice(threadId)?.access
  const asked = askedFor(thread, items, access)
  return asked ? <AskedLine request={asked.request} access={asked.access} /> : null
}
