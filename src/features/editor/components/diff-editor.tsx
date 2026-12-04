import { MergeView, unifiedMergeView } from '@codemirror/merge'
import { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { Columns2Icon, RowsIcon } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { useGit } from '@/features/git/store'
import { useSettings } from '@/features/settings/store'

import { useEditor } from '../store'
import type { DiffMode, DiffTab } from '../types'
import { diffExtensions, languageCompartment, loadDiffBuffer, loadLanguage, reloadDiffIfClean } from '../utils'

const COLLAPSE = { margin: 3, minSize: 6 }

type DiffEditorProps = { tab: DiffTab }

export const DiffEditor = ({ tab }: DiffEditorProps) => {
  const mode = useEditor((state) => state.diffMode)
  const setDiffMode = useEditor((state) => state.setDiffMode)
  const fontSize = useSettings((state) => state.editorFontSize)
  const wordWrap = useSettings((state) => state.editorWordWrap)
  const gitStatus = useGit((state) => state.status)

  const hostRef = useRef<HTMLDivElement>(null)
  const [error, setError] = useState<string | null>(null)
  const [isDeleted, setIsDeleted] = useState(false)
  const [version, setVersion] = useState(0)

  const { id, root, relativePath, path } = tab

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    let cancelled = false
    let destroy: (() => void) | null = null

    const show = async () => {
      try {
        const buffer = await loadDiffBuffer(id, root, relativePath, path)
        if (cancelled) return
        setError(null)
        setIsDeleted(buffer.modified === null)
        const extensions = diffExtensions(id, fontSize, wordWrap)
        const original = buffer.original ?? ''
        const modified = buffer.modified ?? ''
        let views: Array<EditorView>
        if (mode === 'split') {
          const merge = new MergeView({
            a: { doc: original, extensions: extensions.original },
            b: { doc: modified, extensions: extensions.modified },
            parent: host,
            gutter: true,
            collapseUnchanged: COLLAPSE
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
                unifiedMergeView({ original, gutter: true, mergeControls: false, collapseUnchanged: COLLAPSE })
              ]
            })
          })
          views = [view]
          destroy = () => view.destroy()
        }
        views[views.length - 1]?.focus()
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
  }, [id, root, relativePath, path, mode, fontSize, wordWrap, version])

  // A commit, checkout or save elsewhere changes either side; reload unless the user has unsaved edits here.
  useEffect(() => {
    let cancelled = false
    void reloadDiffIfClean(id, root, relativePath).then((changed) => {
      if (changed && !cancelled) setVersion((value) => value + 1)
    })
    return () => {
      cancelled = true
    }
  }, [id, root, relativePath, gitStatus])

  const handleModeChange = (value: string) => {
    if (value === 'split' || value === 'inline') setDiffMode(value satisfies DiffMode)
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-8 shrink-0 items-center gap-2 border-b px-3 text-xs text-muted-foreground">
        <span className="min-w-0 truncate" title={path}>
          {relativePath}
        </span>
        <span className="shrink-0">{isDeleted ? 'HEAD → deleted' : 'HEAD → working tree'}</span>
        <ToggleGroup
          type="single"
          size="sm"
          value={mode}
          onValueChange={handleModeChange}
          aria-label="Diff layout"
          className="ml-auto"
        >
          <ToggleGroupItem value="split" aria-label="Side by side" title="Side by side" className="h-6 px-1.5">
            <Columns2Icon className="size-3.5" />
          </ToggleGroupItem>
          <ToggleGroupItem value="inline" aria-label="Inline" title="Inline" className="h-6 px-1.5">
            <RowsIcon className="size-3.5" />
          </ToggleGroupItem>
        </ToggleGroup>
      </div>
      <div className="relative min-h-0 flex-1 select-text">
        <div ref={hostRef} className="absolute inset-0 overflow-auto" />
        {error ? (
          <div className="absolute inset-0 flex items-center justify-center bg-background p-6 text-center text-sm text-muted-foreground">
            {error}
          </div>
        ) : null}
      </div>
    </div>
  )
}
