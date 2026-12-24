import { useState } from 'react'
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { InboxConnections } from '@/features/connections/components/inbox-connections'
import { useEnvironments } from '@/features/environments/store'
import { InboxDetail } from '@/features/inbox/components/inbox-detail'
import { InboxHeader } from '@/features/inbox/components/inbox-header'
import { InboxList } from '@/features/inbox/components/inbox-list'
import { EVERYWHERE } from '@/features/inbox/constants'
import { inboxSummary, scopedInbox, selectedEntry } from '@/features/inbox/sections'
import type { InboxScope } from '@/features/inbox/types'
import { useInbox, useUpcomingRuns } from '@/features/inbox/utils'
import { InboxJobs } from '@/features/jobs/components/inbox-jobs'
import { useNow } from '@/hooks/use-now'

const NOW_TICK_MS = 30_000

export const Route = createFileRoute('/inbox')({ component: Page })

function Page() {
  const navigate = useNavigate()

  const environments = useEnvironments((state) => state.environments)

  const [pickedScope, setPickedScope] = useState<InboxScope>(EVERYWHERE)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const now = useNow(NOW_TICK_MS)
  const inbox = useInbox(now)
  const scope =
    pickedScope.kind === 'computer' &&
    pickedScope.environmentId !== null &&
    !environments.some((environment) => environment.id === pickedScope.environmentId)
      ? EVERYWHERE
      : pickedScope
  const upcoming = useUpcomingRuns(scope)

  const handleOpen = (threadId: string) => void navigate({ to: '/threads/$threadId', params: { threadId } })

  const shown = scopedInbox(inbox, scope)
  const selected = selectedEntry(shown, selectedId)
  return (
    <div className='flex h-full min-w-0 flex-col bg-background'>
      <InboxHeader summary={inboxSummary(shown)} scope={scope} onScopeChange={setPickedScope} />
      {scope.kind === 'computer' && scope.environmentId !== null ? null : (
        <>
          <InboxConnections />
          <InboxJobs now={now} />
        </>
      )}
      <div className='flex min-h-0 flex-1'>
        <InboxList
          inbox={shown}
          upcoming={upcoming}
          now={now}
          selectedId={selected?.thread.id ?? null}
          onSelect={setSelectedId}
          onOpen={handleOpen}
        />
        <InboxDetail entry={selected} now={now} onOpen={handleOpen} />
      </div>
    </div>
  )
}
