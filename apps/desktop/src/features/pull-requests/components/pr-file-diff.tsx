import { MergeView, unifiedMergeView } from '@codemirror/merge'
import { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { useLingui } from '@lingui/react/macro'
import { useEffect, useRef, useState } from 'react'
import { Skeleton } from '@/components/ui/skeleton'
import { ignoringWhitespace, languageCompartment, loadLanguage, readOnlyExtensions } from '@/features/editor/extensions'
import { reviewNotesExtension } from '@/features/review-notes/extension'
import { DIFF_CONTEXT_OPTIONS } from '@/features/settings/constants'
import { useSettings } from '@/features/settings/store'
import { ipc } from '@/lib/ipc'
import type { PrFile } from '@/lib/ipc'
import { errorText } from '../utils'

type Versions = { original: string; modified: string }

type Load = { key: string } & ({ status: 'ready'; versions: Versions } | { status: 'failed'; message: string })

type PrFileDiffProps = { repo: string; base: string; head: string; file: PrFile; reviewKey: string }

export const PrFileDiff = ({ repo, base, head, file, reviewKey }: PrFileDiffProps) => {
  const { t } = useLingui()
  const fontSize = useSettings((state) => state.editorFontSize)
  const wordWrap = useSettings((state) => state.diffWordWrap)
  const showLineNumbers = useSettings((state) => state.diffLineNumbers)
  const context = useSettings((state) => state.diffContext)
  const layout = useSettings((state) => state.diffLayout)
  const hideWhitespace = useSettings((state) => state.diffHideWhitespace)

  const hostRef = useRef<HTMLDivElement>(null)
  const [load, setLoad] = useState<Load | null>(null)

  const { path } = file
  const originalPath = file.previousPath ?? path
  const key = `${base}:${originalPath}→${head}:${file.path}`

  useEffect(() => {
    let isCurrent = true
    const original = file.status === 'added' ? Promise.resolve(null) : ipc.prFileText(repo, base, originalPath)
    const modified = file.status === 'removed' ? Promise.resolve(null) : ipc.prFileText(repo, head, file.path)
    Promise.all([original, modified])
      .then(([before, after]) => {
        if (isCurrent) setLoad({ key, status: 'ready', versions: { original: before ?? '', modified: after ?? '' } })
      })
      .catch((error: unknown) => {
        if (isCurrent) setLoad({ key, status: 'failed', message: errorText(error) })
      })
    return () => {
      isCurrent = false
    }
  }, [repo, base, head, originalPath, file.path, file.status, key])

  const versions = load?.key === key && load.status === 'ready' ? load.versions : null

  useEffect(() => {
    const host = hostRef.current
    if (!host || !versions) return
    let isCurrent = true
    const extensions = readOnlyExtensions(fontSize, wordWrap, showLineNumbers)
    const { lines } = DIFF_CONTEXT_OPTIONS.find((option) => option.id === context) ?? DIFF_CONTEXT_OPTIONS[0]
    const collapseUnchanged = lines === null ? undefined : { margin: lines, minSize: lines * 2 }
    const diffConfig = hideWhitespace ? ignoringWhitespace : undefined
    const oldNotes = reviewNotesExtension({ key: reviewKey, path: file.path, side: 'old' })
    const newNotes = reviewNotesExtension({ key: reviewKey, path: file.path, side: 'new' })
    let views: Array<EditorView>
    let destroy: () => void
    if (layout === 'split') {
      const merge = new MergeView({
        a: { doc: versions.original, extensions: [extensions, oldNotes] },
        b: { doc: versions.modified, extensions: [extensions, newNotes] },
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
          doc: versions.modified,
          extensions: [
            extensions,
            newNotes,
            unifiedMergeView({
              original: versions.original,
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
    void loadLanguage(file.path).then((language) => {
      if (!isCurrent || !language) return
      for (const view of views) view.dispatch({ effects: languageCompartment.reconfigure(language) })
    })
    return () => {
      isCurrent = false
      destroy()
    }
  }, [versions, layout, context, hideWhitespace, fontSize, wordWrap, showLineNumbers, file.path, reviewKey])

  if (load?.key === key && load.status === 'failed') {
    return <p className='p-4 text-sm text-muted-foreground'>{load.message}</p>
  }
  return (
    <div className='relative min-h-0 flex-1 select-text'>
      <div ref={hostRef} aria-label={t`Changes in ${path}`} className='absolute inset-0 overflow-auto' />
      {versions ? null : (
        <div className='absolute inset-0 flex flex-col gap-2 bg-background p-4'>
          <Skeleton className='h-4 w-1/2' />
          <Skeleton className='h-4 w-2/3' />
          <Skeleton className='h-4 w-1/3' />
        </div>
      )}
    </div>
  )
}
