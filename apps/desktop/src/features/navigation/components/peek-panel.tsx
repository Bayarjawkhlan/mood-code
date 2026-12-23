import { EditorView } from '@codemirror/view'
import { useLingui } from '@lingui/react/macro'
import { useEffect, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { attachView, detachView, loadBuffer, openPeekGroup, revealInFile } from '@/features/editor/buffers'
import {
  fontCompartment,
  fontTheme,
  languageCompartment,
  loadLanguage,
  wrapCompartment,
  wrapExtension
} from '@/features/editor/extensions'
import { useEditor } from '@/features/editor/store'
import { FileIcon } from '@/features/files/components/file-icon'
import { baseName, isInside, relativeTo } from '@/features/files/paths'
import type { DefinitionTarget } from '@/features/language-server/types'
import { useSettings } from '@/features/settings/store'
import { ChevronDownIcon, ChevronUpIcon, SquareArrowOutUpRightIcon, XIcon } from 'lucide-react'
import { folderOf } from '../lookup'

const revealOf = ({ range: { start, end } }: DefinitionTarget) => ({
  line: start.line + 1,
  column: start.character,
  length: start.line === end.line ? end.character - start.character : 0
})

type PeekPanelProps = {
  id: number
  targets: ReadonlyArray<DefinitionTarget>
  onClose: () => void
  onGone: () => void
}

export const PeekPanel = ({ id, targets, onClose, onGone }: PeekPanelProps) => {
  const { t } = useLingui()
  const hostRef = useRef<HTMLDivElement>(null)
  const [index, setIndex] = useState(0)
  const [error, setError] = useState<string | null>(null)

  const target = targets[index] ?? targets[0]
  const isDirty = useEditor((state) => target !== undefined && state.dirty[target.path] === true)

  useEffect(() => {
    if (!hostRef.current || !target) return
    const { path } = target
    const groupId = openPeekGroup(id, path, onGone)
    const view = new EditorView({ parent: hostRef.current })
    let isOver = false
    const show = async () => {
      const { editorFontSize, editorWordWrap } = useSettings.getState()
      try {
        const [slot, language] = await Promise.all([
          loadBuffer(path, groupId, editorFontSize, editorWordWrap),
          loadLanguage(path, useEditor.getState().languages[path])
        ])
        if (isOver || !slot || !attachView(path, groupId, view)) return
        const { line, column } = revealOf(target)
        const { doc } = view.state
        const place = doc.line(Math.min(line, doc.lines))
        const from = Math.min(place.from + column, place.to)
        view.dispatch({
          // Only the cursor: with the name selected, the first Escape would go to undoing that.
          selection: { anchor: from },
          effects: [
            fontCompartment.reconfigure(fontTheme(editorFontSize)),
            wrapCompartment.reconfigure(wrapExtension(editorWordWrap)),
            languageCompartment.reconfigure(language ?? []),
            EditorView.scrollIntoView(from, { y: 'start', yMargin: 24 })
          ]
        })
        setError(null)
        view.focus()
      } catch (reason) {
        if (!isOver) setError(reason instanceof Error ? reason.message : String(reason))
      }
    }
    void show()
    return () => {
      isOver = true
      detachView(path, groupId, view)
      view.destroy()
    }
  }, [id, target, onGone])

  const handleKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || event.defaultPrevented) return
    event.preventDefault()
    onClose()
  }

  if (!target) return null
  const { path } = target
  const root = folderOf(path)
  const shownPath = root !== null && isInside(root, path) ? relativeTo(root, path) : path
  const name = baseName(path)
  const position = index + 1
  const count = targets.length
  const step = (by: number) => setIndex((index + by + count) % count)
  const button = 'icon-action size-6! shrink-0 focus-ring'
  return (
    <div role='group' aria-label={t`Definition in ${name}`} onKeyDown={handleKeyDown} className='flex h-full flex-col'>
      <div className='flex h-7 shrink-0 items-center gap-1.5 border-b border-line bg-sidebar pr-1 pl-2 text-[12px] select-none'>
        <FileIcon name={name} className='size-3.5 shrink-0' />
        <span title={path} className='min-w-0 truncate'>
          {shownPath}
        </span>
        <span className='text-muted-foreground tabular-nums'>{target.range.start.line + 1}</span>
        {isDirty ? <span title={t`Unsaved`} className='size-1.5 shrink-0 rounded-full bg-foreground' /> : null}
        <span className='flex-1' />
        {count > 1 ? (
          <>
            <span className='text-muted-foreground tabular-nums'>{t`${position} of ${count}`}</span>
            <button type='button' aria-label={t`Previous definition`} onClick={() => step(-1)} className={button}>
              <ChevronUpIcon />
            </button>
            <button type='button' aria-label={t`Next definition`} onClick={() => step(1)} className={button}>
              <ChevronDownIcon />
            </button>
          </>
        ) : null}
        <button
          type='button'
          aria-label={t`Open the file`}
          title={t`Open the file`}
          onClick={() => {
            onClose()
            revealInFile(path, revealOf(target))
          }}
          className={button}
        >
          <SquareArrowOutUpRightIcon />
        </button>
        <button type='button' aria-label={t`Close`} title={t`Close`} onClick={onClose} className={button}>
          <XIcon />
        </button>
      </div>
      <div className='relative min-h-0 flex-1 select-text'>
        <div ref={hostRef} data-peek-path={path} inert={error !== null} className='absolute inset-0' />
        {error === null ? null : (
          <p className='absolute inset-0 flex items-center justify-center bg-background p-4 text-[13px] text-muted-foreground'>
            {error}
          </p>
        )}
      </div>
    </div>
  )
}
