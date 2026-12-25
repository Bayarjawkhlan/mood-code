import { AskedLine } from '@/features/bots/asked-line'
import { useWatchedHome } from '@/features/bots/use-home'
import { askedFor } from '@/features/bots/utils'
import { useChoice } from '@/stores/composer'
import { useThread } from '@/stores/threads'
import { useDetail, useTranscript } from '@/stores/transcripts'

export function ThreadAsked({ threadId }: { threadId: string }) {
  const thread = useThread(threadId)
  const { items } = useTranscript(threadId)
  const { approvals, questions } = useDetail(threadId)
  const access = useChoice(threadId)?.access
  const botId = thread?.bot?.botId
  const isIncomplete = access === undefined || !items.some((item) => item.kind === 'user')
  const home = useWatchedHome(botId ?? '', botId !== undefined && isIncomplete)
  const open = [...approvals, ...questions].map(({ requestId }) => requestId)
  const asked = askedFor({ thread, items, access, waiting: home?.waiting ?? [], open })
  return asked ? <AskedLine request={asked.request} access={asked.access} /> : null
}
