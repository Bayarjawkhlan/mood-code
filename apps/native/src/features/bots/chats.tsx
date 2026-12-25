import { memo, useMemo, useState } from 'react'

import { View } from 'react-native'

import { useLingui } from '@lingui/react/macro'
import type { ProjectView, ThreadSummary } from '@mood-code/protocol'

import { GlassCircle } from '@/components/glass'
import { StatusRing } from '@/components/status-ring'
import { newBotChat } from '@/features/bots/actions'
import { chatTitle } from '@/features/bots/labels'
import { Age, MoreRow, Row, SectionTitle } from '@/features/bots/parts'
import { botThreads } from '@/features/bots/utils'
import { SwipeRow } from '@/features/threads/swipe-row'
import { showRowActions } from '@/features/threads/thread-actions'
import { threadRing } from '@/features/threads/utils'
import { openThread } from '@/lib/open-thread'
import { relativeTime } from '@/lib/time'
import { useConnection } from '@/stores/connection'
import { useThreads } from '@/stores/threads'
import { useTheme } from '@/theme/use-theme'

const SHOWN = 8
const SETTLED_STEP = 20

type RowProps = { thread: ThreadSummary; project: ProjectView | undefined; now: number }

const BotThreadRow = memo(function BotThreadRow({ thread, project, now }: RowProps) {
  const theme = useTheme()
  const { t } = useLingui()
  const ring = threadRing(thread)
  const { bot, preview } = thread
  const isSettled = thread.settledAt !== null
  const requester = bot?.role === 'worker' ? bot.requester : null
  const asked = requester === null ? null : t`For ${requester}`
  const status =
    ring === 'working'
      ? t`Working`
      : ring === 'needsYou'
        ? thread.pendingApprovals > 0
          ? t`Needs approval`
          : t`Needs input`
        : null
  const detail = [bot?.role === 'worker' ? project?.name : null, asked, status ?? preview.replace(/\s+/g, ' ')]
  return (
    <SwipeRow thread={thread} compact>
      <Row
        leading={<StatusRing state={isSettled ? 'read' : ring} size={ring === 'doneUnread' ? 10 : 14} decorative />}
        title={chatTitle(t, thread)}
        strong={thread.unread}
        quiet={isSettled}
        detail={detail.filter(Boolean).join(' · ')}
        detailColor={ring === 'needsYou' ? theme.warn : undefined}
        trailing={<Age>{relativeTime(t, thread.settledAt ?? thread.lastActivityAt, now)}</Age>}
        hint={t`Opens the thread`}
        onPress={() => openThread(thread.id)}
        onLongPress={() => showRowActions(thread)}
      />
    </SwipeRow>
  )
})

export function Chats({ botId, now }: { botId: string; now: number }) {
  const { t } = useLingui()
  const connected = useConnection((state) => state.status.kind === 'connected')
  const threads = useThreads((state) => state.threads)
  const projects = useThreads((state) => state.projects)
  const [allShown, setAllShown] = useState(false)
  const [settledShown, setSettledShown] = useState(0)
  const { active, settled } = useMemo(() => botThreads(threads, botId), [threads, botId])
  if (active.length + settled.length === 0) return null

  const projectOf = (thread: ThreadSummary) => projects.find((project) => project.id === thread.projectId)
  const row = (thread: ThreadSummary) => (
    <BotThreadRow key={thread.id} thread={thread} project={projectOf(thread)} now={now} />
  )
  const hidden = allShown ? 0 : Math.max(0, active.length - SHOWN)
  const settledCount = settled.length
  const settledLeft = settledCount - settledShown
  return (
    <View>
      <SectionTitle
        title={t`Chats and workers`}
        count={active.length}
        trailing={
          <GlassCircle
            icon='plus'
            size={36}
            label={t`New chat`}
            disabled={!connected}
            onPress={() => void newBotChat(botId)}
          />
        }
      />
      {active.slice(0, allShown ? undefined : SHOWN).map(row)}
      {hidden > 0 ? <MoreRow label={t`Show ${hidden} more`} onPress={() => setAllShown(true)} /> : null}
      {settledCount > 0 ? (
        <MoreRow
          label={t`Settled (${settledCount})`}
          open={settledShown > 0}
          onPress={() => setSettledShown(settledShown > 0 ? 0 : SETTLED_STEP)}
        />
      ) : null}
      {settled.slice(0, settledShown).map(row)}
      {settledShown > 0 && settledLeft > 0 ? (
        <MoreRow label={t`Show ${settledLeft} more`} onPress={() => setSettledShown(settledShown + SETTLED_STEP)} />
      ) : null}
    </View>
  )
}
