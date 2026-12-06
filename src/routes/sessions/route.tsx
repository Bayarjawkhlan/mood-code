import { createFileRoute, useNavigate, useParams } from '@tanstack/react-router'
import { Fragment, useEffect, useState } from 'react'
import { type Layout, type LayoutChangedMeta, useGroupRef } from 'react-resizable-panels'

import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from '@/components/ui/resizable'
import { useSessionNavigator } from '@/features/sessions/utils'
import { SplitPane } from '@/features/splits/components/split-pane'
import { MIN_SPLIT_WIDTH } from '@/features/splits/constants'
import { useSplits } from '@/features/splits/store'
import { splitKey, splitsLayout, takeStartupSplit } from '@/features/splits/utils'
import { useWorkspace } from '@/features/workspace/store'

export const Route = createFileRoute('/sessions')({
  beforeLoad: ({ preload }) => {
    if (!preload) takeStartupSplit()
  },
  component: Page
})

function Page() {
  const { sessionId, subSessionId } = useParams({ strict: false })
  const navigate = useNavigate()

  const splits = useSplits((state) => state.splits)
  const focused = useSplits((state) => state.focused)
  const resize = useSplits((state) => state.resize)
  const focusedSessionId = useSplits((state) => state.splits[state.focused]?.sessionId ?? null)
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
  }, [sessionId, subSessionId])

  useEffect(() => {
    const { splits: current, focused: index } = useSplits.getState()
    const target = current[index]
    if (!target) {
      void navigate({ to: '/' })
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
  }, [focusedKey, sessionId, subSessionId, navigate])

  useEffect(() => {
    if (focusedSessionId !== null && focusedExists) openSession(focusedSessionId)
  }, [focusedSessionId, focusedExists, openSession])

  useEffect(() => {
    setViewingSession(focusedSessionId)
    return () => setViewingSession(null)
  }, [focusedSessionId, setViewingSession])

  // The library keeps the sizes of panels it already knows, so a split added or closed needs the stored layout pushed.
  useEffect(() => {
    const { splits: current } = useSplits.getState()
    if (current.length > 0) groupRef.current?.setLayout(splitsLayout(current))
  }, [idsKey, groupRef])

  const handleLayoutChanged = (layout: Layout, { isUserInteraction }: LayoutChangedMeta) => {
    if (isUserInteraction) resize(layout)
  }

  return (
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
            <SplitPane split={split} index={index} isFocused={index === focused} showFocus={splits.length > 1} />
          </ResizablePanel>
        </Fragment>
      ))}
    </ResizablePanelGroup>
  )
}
