import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'
import { useSettings } from '@/features/settings/store'
import { createGraphCanvas } from './graph-canvas'
import type { GraphCanvas } from './graph-canvas'
import { useMemory } from './store'
import type { FolderId, GraphColor, GraphSettings, GraphView, VisibleGraph } from './types'

export type GraphHover = { id: string; x: number; y: number; radius: number }

type GraphCanvasInput = {
  isSmall: boolean
  graph: VisibleGraph
  settings: GraphSettings
  colors: ReadonlyMap<FolderId, GraphColor>
  selected: string | null
  matches: ReadonlySet<string> | null
  onOpen: (id: string) => void
  onBackground: () => void
  onLeave?: (view: GraphView | null) => void
}

export const useGraphCanvas = (canvasRef: RefObject<HTMLCanvasElement | null>, input: GraphCanvasInput) => {
  const { isSmall, graph, settings, colors, selected, matches } = input
  const theme = useSettings((state) => state.theme)
  const userThemes = useSettings((state) => state.userThemes)
  const fontFamily = useSettings((state) => state.interfaceFontFamily)

  const viewRef = useRef<GraphCanvas>(null)
  const inputRef = useRef(input)
  const settingsRef = useRef(settings)
  const [hover, setHover] = useState<GraphHover | null>(null)
  const [isBusy, setIsBusy] = useState(false)
  const [swatches, setSwatches] = useState<ReadonlyMap<FolderId, string>>(new Map())

  useLayoutEffect(() => {
    inputRef.current = input
  })

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const view = createGraphCanvas(canvas, {
      isSmall,
      view: isSmall ? null : useMemory.getState().camera,
      onHover: setHover,
      onOpen: (id) => inputRef.current.onOpen(id),
      onBackground: () => inputRef.current.onBackground(),
      onPositions: useMemory.getState().savePositions,
      onBusy: setIsBusy,
      onSwatches: setSwatches
    })
    viewRef.current = view
    return () => {
      inputRef.current.onLeave?.(view.view())
      view.destroy()
      viewRef.current = null
    }
  }, [canvasRef, isSmall])

  useEffect(() => {
    viewRef.current?.setSettings(settings)
  }, [settings])

  useEffect(() => {
    viewRef.current?.setColors(colors)
  }, [colors])

  useEffect(() => {
    viewRef.current?.readColors()
  }, [theme, userThemes, fontFamily])

  // A changed filter lets everything move a little; a changed vault must not.
  useEffect(() => {
    const isFilterNew = settingsRef.current !== settings
    settingsRef.current = settings
    viewRef.current?.setGraph(graph, isSmall ? {} : useMemory.getState().positions, isFilterNew)
  }, [graph, settings, isSmall])

  useEffect(() => {
    viewRef.current?.setMarks({ selected, matches })
  }, [selected, matches])

  return { viewRef, hover, isBusy, swatches }
}
