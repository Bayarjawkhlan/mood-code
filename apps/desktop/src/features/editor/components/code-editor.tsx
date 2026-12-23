import { EditorView } from '@codemirror/view'
import { useEffect, useRef, useState } from 'react'
import { LanguageServerNotice } from '@/features/language-server/components/language-server-notice'
import { useSettings } from '@/features/settings/store'
import { attachView, detachView, loadBuffer } from '../buffers'
import {
  fontCompartment,
  fontTheme,
  languageCompartment,
  loadLanguage,
  wrapCompartment,
  wrapExtension
} from '../extensions'
import { useEditor } from '../store'
import { EditorContextMenu } from './editor-context-menu'

type CodeEditorProps = { groupId: string; path: string }

export const CodeEditor = ({ groupId, path }: CodeEditorProps) => {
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
      if (shownPathRef.current) detachView(shownPathRef.current, groupId, view)
      shownPathRef.current = null
      view.destroy()
      viewRef.current = null
    }
  }, [groupId])

  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    let cancelled = false
    if (shownPathRef.current) detachView(shownPathRef.current, groupId, view)
    shownPathRef.current = null

    const show = async () => {
      try {
        const slot = await loadBuffer(path, groupId, fontSize, wordWrap)
        if (cancelled || !slot || !attachView(path, groupId, view)) return
        setError(null)
        shownPathRef.current = path
        view.dispatch({
          effects: [
            fontCompartment.reconfigure(fontTheme(fontSize)),
            wrapCompartment.reconfigure(wrapExtension(wordWrap))
          ]
        })
        if (useEditor.getState().focusedGroupId === groupId) view.focus()
        const language = await loadLanguage(path)
        if (!cancelled && language && shownPathRef.current === path) {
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
  }, [groupId, path, fontSize, wordWrap])

  return (
    <>
      <LanguageServerNotice path={path} />
      <div className='relative min-h-0 flex-1 select-text'>
        <EditorContextMenu viewRef={viewRef}>
          <div ref={hostRef} className='absolute inset-0' />
        </EditorContextMenu>
        {error ? (
          <div className='absolute inset-0 flex items-center justify-center bg-background p-6 text-center text-sm text-muted-foreground'>
            {error}
          </div>
        ) : null}
      </div>
    </>
  )
}
