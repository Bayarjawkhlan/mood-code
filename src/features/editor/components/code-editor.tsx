import { EditorView } from '@codemirror/view'
import { useEffect, useRef, useState } from 'react'

import { useSettings } from '@/features/settings/store'
import { ipc } from '@/lib/ipc'

import { useEditor } from '../store'
import {
  fontCompartment,
  fontTheme,
  isOpenBuffer,
  languageCompartment,
  loadBuffer,
  loadLanguage,
  reloadIfClean,
  rememberState,
  wrapCompartment,
  wrapExtension
} from '../utils'

export const CodeEditor = () => {
  const activePath = useEditor((state) => state.activePath)

  const fontSize = useSettings((state) => state.editorFontSize)
  const wordWrap = useSettings((state) => state.editorWordWrap)

  const hostRef = useRef<HTMLDivElement>(null)
  const viewRef = useRef<EditorView | null>(null)
  const shownPathRef = useRef<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!hostRef.current) return
    const view = new EditorView({ parent: hostRef.current })
    viewRef.current = view
    return () => {
      if (shownPathRef.current) rememberState(shownPathRef.current, view.state)
      view.destroy()
      viewRef.current = null
    }
  }, [])

  useEffect(() => {
    const view = viewRef.current
    if (!view || !activePath) return
    let cancelled = false
    if (shownPathRef.current) rememberState(shownPathRef.current, view.state)

    const show = async () => {
      try {
        const buffer = await loadBuffer(activePath, fontSize, wordWrap)
        if (cancelled) return
        setError(null)
        view.setState(buffer.state)
        shownPathRef.current = activePath
        view.dispatch({
          effects: [
            fontCompartment.reconfigure(fontTheme(fontSize)),
            wrapCompartment.reconfigure(wrapExtension(wordWrap))
          ]
        })
        view.focus()
        const language = await loadLanguage(activePath)
        if (!cancelled && language && shownPathRef.current === activePath) {
          view.dispatch({ effects: languageCompartment.reconfigure(language) })
        }
      } catch (loadError) {
        if (!cancelled) setError(String(loadError))
      }
    }
    void show()
    return () => {
      cancelled = true
    }
  }, [activePath, fontSize, wordWrap])

  useEffect(() => {
    const unlisten = ipc.onFsChanged((paths) => {
      for (const path of paths) {
        if (isOpenBuffer(path)) void reloadIfClean(path, viewRef.current)
      }
    })
    return () => {
      void unlisten.then((stop) => stop())
    }
  }, [])

  return (
    <div className="relative min-h-0 flex-1 select-text">
      <div ref={hostRef} className="absolute inset-0" />
      {error ? (
        <div className="absolute inset-0 flex items-center justify-center bg-background p-6 text-center text-sm text-muted-foreground">
          {error}
        </div>
      ) : null}
    </div>
  )
}
