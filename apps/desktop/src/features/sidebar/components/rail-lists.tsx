import { useMemo, useState } from 'react'
import { useWorkspace } from '@/features/workspace/store'
import { createReuse, railLists, sameGroup, samePinned, settledThreads } from '../groups'
import { useRail } from '../store'
import { useRailOrder } from '../use-rail-order'
import { RailPinned } from './rail-pinned'
import { RailProjects } from './rail-projects'

export const RailLists = ({ now }: { now: number }) => {
  const threads = useWorkspace((state) => state.threads)
  const projects = useWorkspace((state) => state.projects)
  const filter = useWorkspace((state) => state.projectFilter)
  const search = useWorkspace((state) => state.search)
  const worktrees = useRail((state) => state.pinnedWorktrees)
  const pinOrder = useRail((state) => state.pinOrder)

  const order = useRailOrder()

  const [reuseGroups] = useState(() => createReuse(sameGroup))
  const [reusePinned] = useState(() => createReuse(samePinned))
  const { groups, pinned } = useMemo(() => {
    const lists = railLists(threads, projects, filter, search, now, order, { worktrees, order: pinOrder })
    return { groups: reuseGroups(lists.groups), pinned: reusePinned(lists.pinned) }
  }, [reuseGroups, reusePinned, threads, projects, filter, search, now, order, worktrees, pinOrder])

  const hasOtherMatches =
    groups.length === 0 && (pinned.length > 0 || settledThreads(threads, projects, filter, search).length > 0)
  return (
    <>
      {pinned.length > 0 ? <RailPinned entries={pinned} now={now} /> : null}
      <RailProjects groups={groups} now={now} hasOtherMatches={hasOtherMatches} />
    </>
  )
}
