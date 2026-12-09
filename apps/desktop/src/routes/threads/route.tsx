import { Fragment, useEffect, useRef, useState } from 'react'
import { createFileRoute, useMatch, useNavigate, useParams } from '@tanstack/react-router'
import { useGroupRef } from 'react-resizable-panels'
import type { Layout, LayoutChangedMeta } from 'react-resizable-panels'
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from '@/components/ui/resizable'
import { isRemoteThread } from '@/features/environments/utils'
import { SplitPane } from '@/features/splits/components/split-pane'
import { SplitThreadPicker } from '@/features/splits/components/split-thread-picker'
import { MIN_SPLIT_WIDTH } from '@/features/splits/constants'
import { useSplits } from '@/features/splits/store'
import { isRestoredFocus, splitKey, splitsLayout, takeStartupSplit } from '@/features/splits/utils'
import { useThreadNavigator } from '@/features/threads/utils'
import { useWorkspace } from '@/features/workspace/store'
import { setThreadUnread } from '@/features/workspace/utils'

export const Route = createFileRoute('/threads')({
  beforeLoad: ({ preload }) => {
    if (!preload) takeStartupSplit()
  },
  component: Page
})

function Page() {
  const { threadId, subThreadId, scheduleId } = useParams({ strict: false })
  const isSchedulesList = useMatch({ from: '/threads/schedules', shouldThrow: false }) !== undefined
  const isInbox = useMatch({ from: '/threads/inbox', shouldThrow: false }) !== undefined
  const navigate = useNavigate()

  const splits = useSplits((state) => state.splits)
  const focused = useSplits((state) => state.focused)
  const resize = useSplits((state) => state.resize)
  const focusedThreadId = useSplits((state) => {
    const split = state.splits[state.focused]
    return split && !split.page ? split.threadId : null
  })
  const focusedKey = useSplits((state) => splitKey(state.splits[state.focused]))
  const idsKey = useSplits((state) => state.splits.map((split) => split.id).join())
  const focusedExists = useWorkspace((state) => state.threads.some((thread) => thread.id === focusedThreadId))
  const openThread = useWorkspace((state) => state.openThread)
  const setViewingThread = useWorkspace((state) => state.setViewingThread)

  const groupRef = useGroupRef()
  const areaRef = useRef<HTMLDivElement>(null)
  // Read once: a changed default makes the library re-register its panels, which cancels a drag in progress.
  const [defaultLayout] = useState(() => splitsLayout(useSplits.getState().splits))

  useThreadNavigator()

  // The URL picks what the focused split shows; this must run before the store-to-URL effect below.
  useEffect(() => {
    if (threadId !== undefined) useSplits.getState().show(threadId, subThreadId ?? null)
    else if (scheduleId !== undefined) useSplits.getState().showPage({ kind: 'schedule', scheduleId })
    else if (isSchedulesList) useSplits.getState().showPage({ kind: 'schedules' })
    else if (isInbox) useSplits.getState().showPage({ kind: 'inbox' })
  }, [threadId, subThreadId, scheduleId, isSchedulesList, isInbox])

  useEffect(() => {
    const { splits: current, focused: index } = useSplits.getState()
    const target = current[index]
    if (!target) {
      void navigate({ to: '/' })
      return
    }
    if (target.page?.kind === 'inbox') {
      if (!isInbox) void navigate({ to: '/threads/inbox' })
      return
    }
    if (target.page?.kind === 'schedules') {
      if (!isSchedulesList) void navigate({ to: '/threads/schedules' })
      return
    }
    if (target.page?.kind === 'schedule') {
      const pageId = target.page.scheduleId
      if (pageId !== scheduleId) void navigate({ to: '/threads/schedules/$scheduleId', params: { scheduleId: pageId } })
      return
    }
    if (target.threadId === threadId && target.subId === (subThreadId ?? null)) return
    if (target.subId === null) {
      void navigate({ to: '/threads/$threadId', params: { threadId: target.threadId } })
    } else {
      void navigate({
        to: '/threads/$threadId/$subThreadId',
        params: { threadId: target.threadId, subThreadId: target.subId }
      })
    }
  }, [focusedKey, threadId, subThreadId, scheduleId, isSchedulesList, isInbox, navigate])

  useEffect(() => {
    if (focusedThreadId === null || !focusedExists) return
    // openThread clears the mark here only; the environment that runs the thread must hear it too.
    if (isRemoteThread(focusedThreadId)) setThreadUnread(focusedThreadId, false)
    openThread(focusedThreadId, { keepActiveProject: isRestoredFocus(focusedKey) })
  }, [focusedThreadId, focusedKey, focusedExists, openThread])

  useEffect(() => {
    setViewingThread(focusedThreadId)
    return () => setViewingThread(null)
  }, [focusedThreadId, setViewingThread])

  // The library keeps the sizes of panels it already knows, so a split added or closed needs the stored layout pushed.
  // Panels register after this commit, and setLayout throws for ids the group doesn't hold yet, so wait for them.
  useEffect(() => {
    let frame = 0
    let tries = 0
    const push = () => {
      const group = groupRef.current
      const { splits: current } = useSplits.getState()
      if (!group || current.length === 0) return
      const known = Object.keys(group.getLayout())
      const ready = known.length === current.length && current.every((split) => known.includes(split.id))
      if (ready) group.setLayout(splitsLayout(current))
      else if (++tries < 60) frame = requestAnimationFrame(push)
    }
    push()
    return () => cancelAnimationFrame(frame)
  }, [idsKey, groupRef])

  useEffect(() => {
    const area = areaRef.current
    if (!area) return
    const measure = () => useSplits.getState().setAreaWidth(area.clientWidth)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(area)
    return () => observer.disconnect()
  }, [])

  const handleLayoutChanged = (layout: Layout, { isUserInteraction }: LayoutChangedMeta) => {
    if (isUserInteraction) resize(layout)
  }

  return (
    <div ref={areaRef} className='h-full overflow-x-auto overflow-y-hidden overscroll-x-contain'>
      {/* Splits keep their minimum width when the card narrows after they were placed; the row scrolls instead. */}
      <ResizablePanelGroup
        orientation='horizontal'
        groupRef={groupRef}
        defaultLayout={defaultLayout}
        onLayoutChanged={handleLayoutChanged}
        style={{ minWidth: splits.length * MIN_SPLIT_WIDTH }}
      >
        {splits.map((split, index) => (
          <Fragment key={split.id}>
            {index > 0 ? <ResizableHandle /> : null}
            <ResizablePanel id={split.id} minSize={MIN_SPLIT_WIDTH}>
              <SplitPane split={split} index={index} isFocused={index === focused} isSplit={splits.length > 1} />
            </ResizablePanel>
          </Fragment>
        ))}
      </ResizablePanelGroup>
      <SplitThreadPicker />
    </div>
  )
}
