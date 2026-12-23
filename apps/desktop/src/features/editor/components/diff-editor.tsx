import { MergeView, unifiedMergeView } from '@codemirror/merge'
import type { DiffConfig } from '@codemirror/merge'
import { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { useLingui } from '@lingui/react/macro'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Toggle } from '@/components/ui/toggle'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { baseName } from '@/features/files/paths'
import { goToChange, revertAt, stageAt } from '@/features/git-editor/commands'
import { changesInDiff } from '@/features/git-editor/diff-actions'
import { useGitEditor } from '@/features/git-editor/store'
import { useGit } from '@/features/git/store'
import { ReviewBar } from '@/features/review-notes/components/review-bar'
import { reviewNotesExtension } from '@/features/review-notes/extension'
import { reviewKey } from '@/features/review-notes/store'
import { DIFF_CONTEXT_OPTIONS } from '@/features/settings/constants'
import { useSettings } from '@/features/settings/store'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { cn } from '@/lib/utils'
import { ChevronDownIcon, ChevronUpIcon, Columns2Icon, PilcrowIcon, PlusIcon, RowsIcon, Undo2Icon } from 'lucide-react'
import {
  diffExtensions,
  diffOriginal,
  diffRevision,
  loadDiffBuffer,
  reloadDiffIfClean,
  subscribeDiffs
} from '../buffers'
import { ignoringWhitespace, languageCompartment, loadLanguage } from '../extensions'
import { useEditor } from '../store'
import type { DiffMode, DiffTab } from '../types'

type DiffEditorProps = { groupId: string; tab: DiffTab }

export const DiffEditor = ({ groupId, tab }: DiffEditorProps) => {
  const { t } = useLingui()
  const setDiffView = useEditor((state) => state.setDiffView)
  const fontSize = useSettings((state) => state.editorFontSize)
  const wordWrap = useSettings((state) => state.diffWordWrap)
  const showLineNumbers = useSettings((state) => state.diffLineNumbers)
  const context = useSettings((state) => state.diffContext)
  const gitStatus = useGit((state) => state.status)
  const canStage = useGitEditor((state) => state.bases[tab.path]?.type === 'known')
  const isComparing = useEditor((state) => state.diskChanges[tab.id]?.isComparing === true)

  const hostRef = useRef<HTMLDivElement>(null)
  const viewsRef = useRef<ReadonlyArray<EditorView>>([])
  const [error, setError] = useState<string | null>(null)
  const [isDeleted, setIsDeleted] = useState(false)

  const { id, root, relativePath, path, mode, hideWhitespace, originalPath, versus } = tab
  // Lines can be staged and discarded only against the last commit.
  const isAgainstHead = versus === undefined && originalPath === undefined

  const revision = useSyncExternalStore(subscribeDiffs, () => diffRevision(id))

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    let cancelled = false
    let destroy: (() => void) | null = null

    const show = async () => {
      try {
        const buffer = await loadDiffBuffer(id, root, relativePath, path, originalPath, versus)
        if (cancelled) return
        setError(null)
        setIsDeleted(buffer.modified === null)
        const extensions = diffExtensions(id, fontSize, wordWrap, showLineNumbers)
        const key = reviewKey({ kind: 'local', root })
        // Notes stand at lines of the last commit and the file, so other versions show none.
        const notesOn = (side: 'old' | 'new') =>
          isAgainstHead ? reviewNotesExtension({ key, path: relativePath, side }) : []
        const actions = isAgainstHead && !isComparing ? changesInDiff(path, id) : { old: [], shown: [] }
        const original = diffOriginal(id)
        const modified = buffer.modified ?? ''
        const diffConfig: DiffConfig | undefined = hideWhitespace ? ignoringWhitespace : undefined
        const { lines } = DIFF_CONTEXT_OPTIONS.find((option) => option.id === context) ?? DIFF_CONTEXT_OPTIONS[0]
        const collapseUnchanged = lines === null ? undefined : { margin: lines, minSize: lines * 2 }
        let views: Array<EditorView>
        if (mode === 'split') {
          const merge = new MergeView({
            a: { doc: original, extensions: [extensions.original, notesOn('old'), actions.old] },
            b: { doc: modified, extensions: [extensions.modified, notesOn('new'), actions.shown] },
            parent: host,
            gutter: true,
            collapseUnchanged,
            diffConfig
          })
          views = [merge.a, merge.b]
          destroy = () => merge.destroy()
        } else {
          const view = new EditorView({
            parent: host,
            state: EditorState.create({
              doc: modified,
              extensions: [
                extensions.modified,
                notesOn('new'),
                actions.shown,
                unifiedMergeView({
                  original,
                  gutter: true,
                  mergeControls: false,
                  collapseUnchanged,
                  diffConfig
                })
              ]
            })
          })
          views = [view]
          destroy = () => view.destroy()
        }
        viewsRef.current = views
        if (useEditor.getState().focusedGroupId === groupId) views.at(-1)?.focus()
        const language = await loadLanguage(path)
        if (cancelled || !language) return
        for (const view of views) view.dispatch({ effects: languageCompartment.reconfigure(language) })
      } catch (loadError) {
        if (!cancelled) setError(String(loadError))
      }
    }
    void show()
    return () => {
      cancelled = true
      destroy?.()
    }
  }, [
    groupId,
    id,
    root,
    relativePath,
    path,
    originalPath,
    versus,
    isAgainstHead,
    isComparing,
    mode,
    hideWhitespace,
    fontSize,
    wordWrap,
    showLineNumbers,
    context,
    revision
  ])

  // A commit, checkout or save elsewhere changes either side; reload unless the user has unsaved edits here.
  useEffect(() => {
    void reloadDiffIfClean(id, root, relativePath, originalPath, versus)
  }, [id, root, relativePath, originalPath, versus, gitStatus])

  // The side with a selection, else the one last clicked, else the file as it is now.
  const viewInUse = () => {
    const views = viewsRef.current
    return (
      views.find((view) => view.state.selection.ranges.some((range) => !range.empty)) ??
      views.find((view) => view.hasFocus) ??
      views.at(-1) ??
      null
    )
  }

  const titleOf = () => {
    if (isComparing) return t`On disk → unsaved`
    if (versus?.modified) {
      const { label } = versus.modified
      return versus.original.name === null ? t`new in ${label}` : `${versus.original.label} → ${label}`
    }
    const other = versus?.original.label ?? (originalPath && baseName(originalPath))
    if (other) return isDeleted ? t`${other} → deleted` : t`${other} → working tree`
    return isDeleted ? t`HEAD → deleted` : t`HEAD → working tree`
  }

  const handleModeChange = (value: string) => {
    if (value !== 'split' && value !== 'inline') return
    setDiffView({ groupId, tabId: id }, { mode: value satisfies DiffMode })
  }

  return (
    <div className='flex min-h-0 flex-1 flex-col'>
      <div className='flex h-8 shrink-0 items-center gap-2 border-b px-3 text-xs text-muted-foreground'>
        <span className='min-w-0 truncate' title={path}>
          {relativePath}
        </span>
        <span className='min-w-0 shrink-[2] truncate'>{titleOf()}</span>
        {isAgainstHead && canStage && !isComparing ? (
          <div className='ml-auto flex shrink-0 items-center'>
            <IconTooltip label={t`Previous change`} command='editor.previousChange'>
              <button
                type='button'
                aria-label={t`Previous change`}
                onClick={() => goToChange(viewInUse(), -1)}
                className='icon-action size-6! focus-ring'
              >
                <ChevronUpIcon />
              </button>
            </IconTooltip>
            <IconTooltip label={t`Next change`} command='editor.nextChange'>
              <button
                type='button'
                aria-label={t`Next change`}
                onClick={() => goToChange(viewInUse(), 1)}
                className='icon-action size-6! focus-ring'
              >
                <ChevronDownIcon />
              </button>
            </IconTooltip>
            <IconTooltip label={t`Stage or unstage the change or the selected lines`} command='editor.stageChange'>
              <button
                type='button'
                aria-label={t`Stage or unstage the change or the selected lines`}
                onClick={() => stageAt(viewInUse())}
                className='icon-action size-6! focus-ring'
              >
                <PlusIcon />
              </button>
            </IconTooltip>
            <IconTooltip label={t`Discard the change or the selected lines`} command='editor.revertChange'>
              <button
                type='button'
                aria-label={t`Discard the change or the selected lines`}
                onClick={() => revertAt(viewInUse())}
                className='icon-action size-6! focus-ring'
              >
                <Undo2Icon />
              </button>
            </IconTooltip>
          </div>
        ) : null}
        <IconTooltip label={t`Hide whitespace changes`}>
          <Toggle
            size='sm'
            pressed={hideWhitespace}
            onPressedChange={(pressed) => setDiffView({ groupId, tabId: id }, { hideWhitespace: pressed })}
            aria-label={t`Hide whitespace changes`}
            className={cn('h-6 px-1.5', !(isAgainstHead && canStage && !isComparing) && 'ml-auto')}
          >
            <PilcrowIcon className='size-3.5' />
          </Toggle>
        </IconTooltip>
        <ToggleGroup type='single' size='sm' value={mode} onValueChange={handleModeChange} aria-label={t`Diff layout`}>
          <IconTooltip label={t`Side by side`}>
            <ToggleGroupItem value='split' aria-label={t`Side by side`} className='h-6 px-1.5'>
              <Columns2Icon className='size-3.5' />
            </ToggleGroupItem>
          </IconTooltip>
          <IconTooltip label={t`Inline`}>
            <ToggleGroupItem value='inline' aria-label={t`Inline`} className='h-6 px-1.5'>
              <RowsIcon className='size-3.5' />
            </ToggleGroupItem>
          </IconTooltip>
        </ToggleGroup>
      </div>
      {isAgainstHead ? <ReviewBar target={{ kind: 'local', root }} /> : null}
      <div className='relative min-h-0 flex-1 select-text'>
        <div ref={hostRef} className='absolute inset-0 overflow-auto' />
        {error ? (
          <div className='absolute inset-0 flex items-center justify-center bg-background p-6 text-center text-sm text-muted-foreground'>
            {error}
          </div>
        ) : null}
      </div>
    </div>
  )
}
