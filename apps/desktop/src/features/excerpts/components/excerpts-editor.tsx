import { EditorView } from '@codemirror/view'
import { Plural, Trans, useLingui } from '@lingui/react/macro'
import { useEffect, useRef } from 'react'
import { Spinner } from '@/components/ui/spinner'
import { EditorContextMenu } from '@/features/editor/components/editor-context-menu'
import { fontCompartment, fontTheme, wrapCompartment, wrapExtension } from '@/features/editor/extensions'
import { useEditor } from '@/features/editor/store'
import { displayPath } from '@/features/editor/utils'
import { baseName } from '@/features/files/paths'
import { useSettings } from '@/features/settings/store'
import { useExcerpts } from '../store'
import type { Unread } from '../types'
import { attachExcerpts, detachExcerpts } from '../views'

type ExcerptsEditorProps = { groupId: string; tabId: string }

export const ExcerptsEditor = ({ groupId, tabId }: ExcerptsEditorProps) => {
  const info = useExcerpts((state) => state.byTab[tabId])
  const fontSize = useSettings((state) => state.editorFontSize)
  const wordWrap = useSettings((state) => state.editorWordWrap)

  const hostRef = useRef<HTMLDivElement>(null)
  const viewRef = useRef<EditorView | null>(null)

  const isReady = info !== undefined && !info.isLoading && info.count > 0

  useEffect(() => {
    if (!hostRef.current || !isReady) return
    const view = new EditorView({ parent: hostRef.current })
    viewRef.current = view
    attachExcerpts(tabId, view)
    if (useEditor.getState().focusedGroupId === groupId) view.focus()
    return () => {
      detachExcerpts(tabId, view)
      view.destroy()
      viewRef.current = null
    }
  }, [groupId, tabId, isReady])

  useEffect(() => {
    viewRef.current?.dispatch({
      effects: [fontCompartment.reconfigure(fontTheme(fontSize)), wrapCompartment.reconfigure(wrapExtension(wordWrap))]
    })
  }, [isReady, fontSize, wordWrap])

  return (
    <>
      {info && (info.hidden > 0 || info.unread.length > 0) ? (
        <LeftOutLine hidden={info.hidden} unread={info.unread} />
      ) : null}
      <div data-excerpts={tabId} className='relative min-h-0 flex-1 select-text'>
        <EditorContextMenu>
          <div ref={hostRef} className='absolute inset-0' />
        </EditorContextMenu>
        {isReady ? null : (
          <div
            role='status'
            className='absolute inset-0 flex items-center justify-center gap-2 text-[13px] text-muted-foreground'
          >
            {info?.isLoading ? (
              <>
                <Spinner className='size-3.5' />
                <Trans>Reading the files…</Trans>
              </>
            ) : (
              <Trans>None of these files can be shown here.</Trans>
            )}
          </div>
        )}
      </div>
    </>
  )
}

const LeftOutLine = ({ hidden, unread }: { hidden: number; unread: ReadonlyArray<Unread> }) => {
  const { t } = useLingui()
  const names = unread.map(({ path }) => baseName(path)).join(', ')
  const reasons = unread.map(({ path, reason }) => `${displayPath(path)}: ${reason}`).join('\n')
  return (
    <div
      role='status'
      className='flex shrink-0 flex-col gap-0.5 border-b border-line bg-sidebar px-3 py-1 text-[12px] text-muted-foreground'
    >
      {hidden > 0 ? (
        <p>
          <Plural
            value={hidden}
            one='# more place is not shown. Narrow the list to see it.'
            other='# more places are not shown. Narrow the list to see them.'
          />
        </p>
      ) : null}
      {unread.length > 0 ? <p title={reasons} className='truncate'>{t`Not opened: ${names}`}</p> : null}
    </div>
  )
}
