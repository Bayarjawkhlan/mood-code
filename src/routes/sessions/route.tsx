import { createFileRoute, useMatch, useNavigate, useParams } from '@tanstack/react-router'
import { Fragment, useEffect, useState } from 'react'
import { type Layout, type LayoutChangedMeta, useGroupRef } from 'react-resizable-panels'

import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from '@/components/ui/resizable'
import { useSessionNavigator } from '@/features/sessions/utils'
import { SplitPane } from '@/features/splits/components/split-pane'
import { SplitSessionPicker } from '@/features/splits/components/split-session-picker'
import { MIN_SPLIT_WIDTH } from '@/features/splits/constants'
import { useSplits } from '@/features/splits/store'
import { isRestoredFocus, splitKey, splitsLayout, takeStartupSplit } from '@/features/splits/utils'
import { useWorkspace } from '@/features/workspace/store'

export const Route = createFileRoute('/sessions')({
  beforeLoad: ({ preload }) => {
    if (!preload) takeStartupSplit()
  },
  component: Page
})

function Page() {
  const { sessionId, subSessionId, scheduleId } = useParams({ strict: false })
  const isSchedulesList = useMatch({ from: '/sessions/schedules', shouldThrow: false }) !== undefined
  const navigate = useNavigate()

  const splits = useSplits((state) => state.splits)
  const focused = useSplits((state) => state.focused)
  const resize = useSplits((state) => state.resize)
  const focusedSessionId = useSplits((state) => {
    const split = state.splits[state.focused]
    return split && !split.page ? split.sessionId : null
  })
  const focusedKey = useSplits((state) => splitKey(state.splits[state.focused]))
  const idsKey = useSplits((state) => state.splits.map((split) => split.id).join())
  const focusedExists = useWorkspace((state) => state.sessions.some((session) => session.id === focusedSessionId))
  const openSession = useWorkspace((state) => state.openSession)
  const setViewingSession = useWorkspace((state) => state.setViewingSession)

  const groupRef = useGroupRef()
  // Read once: a changed default makes the library re-register its panels, which cancels a drag in progress.
  const [defaultLayout] = useState(() => splitsLayout(useSplits.getState().splits))

  useSessionNavigator()

  // The URL picks what the focused split shows; this must run before the store-to-URL effect below.
  useEffect(() => {
    if (sessionId !== undefined) useSplits.getState().show(sessionId, subSessionId ?? null)
    else if (scheduleId !== undefined) useSplits.getState().showPage({ kind: 'schedule', scheduleId })
    else if (isSchedulesList) useSplits.getState().showPage({ kind: 'schedules' })
  }, [sessionId, subSessionId, scheduleId, isSchedulesList])

  useEffect(() => {
    const { splits: current, focused: index } = useSplits.getState()
    const target = current[index]
    if (!target) {
      void navigate({ to: '/' })
      return
    }
    if (target.page?.kind === 'schedules') {
      if (!isSchedulesList) void navigate({ to: '/sessions/schedules' })
      return
    }
    if (target.page?.kind === 'schedule') {
      const pageId = target.page.scheduleId
      if (pageId !== scheduleId)
        void navigate({ to: '/sessions/schedules/$scheduleId', params: { scheduleId: pageId } })
      return
    }
    if (target.sessionId === sessionId && target.subId === (subSessionId ?? null)) return
    if (target.subId === null) {
      void navigate({ to: '/sessions/$sessionId', params: { sessionId: target.sessionId } })
    } else {
      void navigate({
        to: '/sessions/$sessionId/$subSessionId',
        params: { sessionId: target.sessionId, subSessionId: target.subId }
      })
    }
  }, [focusedKey, sessionId, subSessionId, scheduleId, isSchedulesList, navigate])

  useEffect(() => {
    if (focusedSessionId === null || !focusedExists) return
    openSession(focusedSessionId, { keepActiveProject: isRestoredFocus(focusedKey) })
  }, [focusedSessionId, focusedKey, focusedExists, openSession])

  useEffect(() => {
    setViewingSession(focusedSessionId)
    return () => setViewingSession(null)
  }, [focusedSessionId, setViewingSession])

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

  const handleLayoutChanged = (layout: Layout, { isUserInteraction }: LayoutChangedMeta) => {
    if (isUserInteraction) resize(layout)
  }

  return (
    <>
      <ResizablePanelGroup
        orientation="horizontal"
        groupRef={groupRef}
        defaultLayout={defaultLayout}
        onLayoutChanged={handleLayoutChanged}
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
      <SplitSessionPicker />
    </>
  )
}
