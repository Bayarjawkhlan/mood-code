import type { Extension } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { Trans } from '@lingui/react/macro'
import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { isRemotePath } from '@/features/environments/mirror'
import { UnreadableFile } from '@/features/files/text'
import { ConflictBar } from '@/features/git-editor/components/conflict-bar'
import { LanguageServerNotice } from '@/features/language-server/components/language-server-notice'
import { Breadcrumbs } from '@/features/navigation/components/breadcrumbs'
import { useSettings } from '@/features/settings/store'
import { useWatchedSymbols } from '@/features/symbols/watch'
import { attachView, detachView, loadBuffer } from '../buffers'
import {
  fontCompartment,
  fontTheme,
  languageCompartment,
  loadLanguage,
  wrapCompartment,
  wrapExtension
} from '../extensions'
import { useStatus } from '../status'
import { useEditor } from '../store'
import { EditorContextMenu } from './editor-context-menu'
import { EditorStatusBar } from './editor-status-bar'
import { EncodingItems } from './encoding-items'
import { LargeFileNotice } from './large-file-notice'

type CodeEditorProps = { groupId: string; path: string }

const isLarge = (path: string) => useStatus.getState().large[path] !== undefined

export const CodeEditor = ({ groupId, path }: CodeEditorProps) => {
  const fontSize = useSettings((state) => state.editorFontSize)
  const wordWrap = useSettings((state) => state.editorWordWrap)
  const hasBreadcrumbs = useSettings((state) => state.editorBreadcrumbs)
  const encoding = useEditor((state) => state.encodings[path])
  const large = useStatus((state) => state.large[path])
  const languageName = useEditor((state) => state.languages[path])

  const hostRef = useRef<HTMLDivElement>(null)
  const viewRef = useRef<EditorView | null>(null)
  const shownPathRef = useRef<string | null>(null)
  const languageRef = useRef<{ path: string; language: Extension } | null>(null)
  const [error, setError] = useState<{ message: string; canReopen: boolean } | null>(null)

  useWatchedSymbols(path)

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
            wrapCompartment.reconfigure(wrapExtension(wordWrap && !isLarge(path))),
            ...(languageRef.current?.path === path && !isLarge(path)
              ? [languageCompartment.reconfigure(languageRef.current.language)]
              : [])
          ]
        })
        // React lifts it only after this, and a text that is inert takes no focus.
        hostRef.current?.removeAttribute('inert')
        if (useEditor.getState().focusedGroupId === groupId) view.focus()
      } catch (loadError) {
        if (cancelled) return
        const message = loadError instanceof Error ? loadError.message : String(loadError)
        const isUnknown = loadError instanceof UnreadableFile && loadError.type === 'unknownEncoding'
        setError({ message, canReopen: isUnknown && !isRemotePath(path) })
      }
    }
    void show()
    return () => {
      cancelled = true
    }
  }, [groupId, path, encoding, fontSize, wordWrap])

  useEffect(() => {
    let cancelled = false
    const show = async () => {
      const language = await loadLanguage(path, languageName)
      const view = viewRef.current
      if (cancelled || !view) return
      languageRef.current = { path, language: language ?? [] }
      if (shownPathRef.current === path && !isLarge(path))
        view.dispatch({ effects: languageCompartment.reconfigure(language ?? []) })
    }
    show().catch((reason: unknown) => console.error('Could not load the language', reason))
    return () => {
      cancelled = true
    }
  }, [path, languageName])

  return (
    <>
      <ConflictBar path={path} />
      {hasBreadcrumbs ? <Breadcrumbs key={path} groupId={groupId} path={path} /> : null}
      {large ? <LargeFileNotice cutFrom={large.cutFrom} /> : <LanguageServerNotice path={path} />}
      <div className='relative min-h-0 flex-1 select-text'>
        <EditorContextMenu path={path} viewRef={viewRef}>
          <div ref={hostRef} inert={error !== null} className='absolute inset-0' />
        </EditorContextMenu>
        {error ? (
          <div className='absolute inset-0 flex flex-col items-center justify-center gap-3 bg-background p-6 text-center text-sm text-muted-foreground'>
            {error.message}
            {error.canReopen ? (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button size='sm' variant='outline'>
                    <Trans>Reopen as…</Trans>
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent className='max-h-80 w-56 overflow-y-auto'>
                  <EncodingItems path={path} />
                </DropdownMenuContent>
              </DropdownMenu>
            ) : null}
          </div>
        ) : null}
      </div>
      {error ? null : <EditorStatusBar groupId={groupId} path={path} />}
    </>
  )
}
