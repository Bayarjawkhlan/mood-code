import { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { Plural, Trans, useLingui } from '@lingui/react/macro'
import { useEffect, useRef } from 'react'
import type { KeyboardEvent } from 'react'
import { Button } from '@/components/ui/button'
import { languageCompartment, loadLanguage, readOnlyExtensions } from '@/features/editor/extensions'
import { useEditor } from '@/features/editor/store'
import { useSettings } from '@/features/settings/store'
import { useCommandKeys } from '@/features/shortcuts/store'
import { formatCombo } from '@/features/shortcuts/utils'
import { ChevronDownIcon, ChevronUpIcon, MinusIcon, PlusIcon, Undo2Icon, XIcon } from 'lucide-react'
import { revert, stage } from '../actions'
import { changeInPanel, closeChangePanel, openChange, useChangePanel } from '../change-panel'
import { pickHunks } from '../lines'

const OldLines = ({ path, text }: { path: string; text: string }) => {
  const fontSize = useSettings((state) => state.editorFontSize)
  const languageName = useEditor((state) => state.languages[path])

  const hostRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!hostRef.current) return
    let isOver = false
    const view = new EditorView({
      parent: hostRef.current,
      state: EditorState.create({ doc: text, extensions: readOnlyExtensions(fontSize, false, false) })
    })
    loadLanguage(path, languageName).then(
      (language) => {
        if (!isOver && language) view.dispatch({ effects: languageCompartment.reconfigure(language) })
      },
      (error: unknown) => console.error('Could not load the language', error)
    )
    return () => {
      isOver = true
      view.destroy()
    }
  }, [path, languageName, text, fontSize])

  return (
    <div
      ref={hostRef}
      className='max-h-60 overflow-auto bg-[color-mix(in_srgb,var(--diff-deleted)_10%,transparent)] select-text [&_.cm-editor]:bg-transparent! [&_.cm-gutters]:hidden!'
    />
  )
}

type ChangePanelProps = { id: number; path: string; view: EditorView }

export const ChangePanel = ({ id, path, view }: ChangePanelProps) => {
  const { t } = useLingui()
  const info = useChangePanel((state) => state.byId[id])
  const stageKeys = useCommandKeys('editor.stageChange')
  const revertKeys = useCommandKeys('editor.revertChange')

  const handleKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || event.defaultPrevented) return
    event.preventDefault()
    closeChangePanel(view)
  }

  // The panel may be a moment behind the text, so each action looks up its change again.
  const withChange = (action: (change: NonNullable<ReturnType<typeof changeInPanel>>) => void) => () => {
    const change = changeInPanel(view, path)
    if (change) action(change)
    else closeChangePanel(view)
  }

  const step = (by: 1 | -1) =>
    withChange(({ changes, index }) => {
      const { length } = changes.hunks
      openChange(view, path, (index + by + length) % length)
    })

  if (!info) return null
  const { number, count, before, removed, added, isStaged } = info
  const handleStage = withChange(
    ({ changes, hunk }) => void stage({ path, docId: path }, changes, pickHunks([hunk]), !isStaged)
  )
  const titled = (label: string, keys: typeof stageKeys) => (keys ? `${label} (${formatCombo(keys)})` : label)
  return (
    <div
      role='group'
      data-change-panel
      tabIndex={-1}
      aria-label={t`Change ${number} of ${count}`}
      onKeyDown={handleKeyDown}
      className='flex flex-col outline-none'
    >
      <div className='flex min-h-7 flex-wrap items-center gap-1 border-b border-line bg-sidebar px-1.5 py-0.5 text-[12px] select-none last:border-b-0'>
        <span className='mr-auto min-w-0 truncate pl-0.5 text-muted-foreground tabular-nums'>
          {t`Change ${number} of ${count}`}
          {' · '}
          {removed === 0 ? (
            <Plural value={added} one='# new line' other='# new lines' />
          ) : added === 0 ? (
            <Plural value={removed} one='# line removed' other='# lines removed' />
          ) : (
            <Trans>before:</Trans>
          )}
        </span>
        <Button
          size='xs'
          variant='outline'
          title={titled(t`Put the lines of the last commit back`, revertKeys)}
          onClick={withChange(({ changes, hunk }) => void revert({ path, docId: path }, changes, pickHunks([hunk])))}
        >
          <Undo2Icon />
          <Trans>Revert</Trans>
        </Button>
        <Button
          size='xs'
          variant='outline'
          title={titled(
            isStaged ? t`Take this change out of the next commit` : t`Put this change in the next commit`,
            stageKeys
          )}
          onClick={(event) => {
            // The second click of a double-click would take back what the first one did.
            if (event.detail < 2) handleStage()
          }}
        >
          {isStaged ? <MinusIcon /> : <PlusIcon />}
          {isStaged ? <Trans>Unstage</Trans> : <Trans>Stage</Trans>}
        </Button>
        <button
          type='button'
          aria-label={t`Previous change`}
          title={t`Previous change`}
          disabled={count < 2}
          onClick={step(-1)}
          className='icon-action size-6! shrink-0 focus-ring'
        >
          <ChevronUpIcon />
        </button>
        <button
          type='button'
          aria-label={t`Next change`}
          title={t`Next change`}
          disabled={count < 2}
          onClick={step(1)}
          className='icon-action size-6! shrink-0 focus-ring'
        >
          <ChevronDownIcon />
        </button>
        <button
          type='button'
          aria-label={t`Close`}
          title={t`Close`}
          onClick={() => closeChangePanel(view)}
          className='icon-action size-6! shrink-0 focus-ring'
        >
          <XIcon />
        </button>
      </div>
      {removed > 0 ? <OldLines path={path} text={before} /> : null}
    </div>
  )
}
