import { Fragment, useEffect, useRef, useState } from 'react'
import { createFileRoute, useNavigate, useParams } from '@tanstack/react-router'
import { useGroupRef } from 'react-resizable-panels'
import type { Layout, LayoutChangedMeta } from 'react-resizable-panels'
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from '@/components/ui/resizable'
import { isRemoteThread } from '@/features/environments/utils'
import { SplitPane } from '@/features/splits/components/split-pane'
import { ThreadsEmpty } from '@/features/splits/components/threads-empty'
import { MIN_SPLIT_WIDTH } from '@/features/splits/constants'
import { useSplits } from '@/features/splits/store'
import { isRestoredFocus, splitKey, splitsLayout, takeStartupSplit } from '@/features/splits/utils'
import { useTabs } from '@/features/tabs/store'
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
  const { threadId, subThreadId } = useParams({ strict: false })
  const navigate = useNavigate()

  const splits = useSplits((state) => state.splits)
  const focused = useSplits((state) => state.focused)
  const resize = useSplits((state) => state.resize)
  const focusedThreadId = useSplits((state) => state.splits[state.focused]?.threadId ?? null)
  const focusedKey = useSplits((state) => splitKey(state.splits[state.focused]))
  const idsKey = useSplits((state) => state.splits.map((split) => split.id).join())
  const threadIdsKey = useSplits((state) => state.splits.map((split) => split.threadId).join('\n'))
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
  }, [threadId, subThreadId])

  useEffect(() => {
    const { splits: current, focused: index } = useSplits.getState()
    const target = current[index]
    if (!target) {
      if (threadId !== undefined) void navigate({ to: '/threads' })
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
  }, [focusedKey, threadId, subThreadId, navigate])

  useEffect(() => {
    if (focusedThreadId === null || !focusedExists) return
    // openThread clears the mark here only; the environment that runs the thread must hear it too.
    if (isRemoteThread(focusedThreadId)) setThreadUnread(focusedThreadId, false)
    openThread(focusedThreadId, { keepActiveProject: isRestoredFocus(focusedKey) })
  }, [focusedThreadId, focusedKey, focusedExists, openThread])

  useEffect(() => {
    if (threadIdsKey === '') return
    const known = new Set(useWorkspace.getState().threads.map((thread) => thread.id))
    for (const id of threadIdsKey.split('\n')) if (known.has(id)) useTabs.getState().openThread(id)
  }, [threadIdsKey, focusedExists])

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
      {splits.length === 0 ? <ThreadsEmpty /> : null}
      {/* Splits keep their minimum width when the card narrows after they were placed; the row scrolls instead. */}
      <ResizablePanelGroup
        orientation='horizontal'
        groupRef={groupRef}
        defaultLayout={defaultLayout}
        onLayoutChanged={handleLayoutChanged}
        style={{ minWidth: splits.length * MIN_SPLIT_WIDTH }}
        className={splits.length === 0 ? 'hidden' : undefined}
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
    </div>
  )
}
