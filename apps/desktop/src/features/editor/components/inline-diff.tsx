import { unifiedMergeView } from '@codemirror/merge'
import { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { useEffect, useRef } from 'react'
import { useSettings } from '@/features/settings/store'
import { cn } from '@/lib/utils'
import { languageCompartment, loadLanguage, readOnlyExtensions } from '../extensions'

type InlineDiffProps = { path: string; original: string; modified: string; className?: string }

export const InlineDiff = ({ path, original, modified, className }: InlineDiffProps) => {
  const fontSize = useSettings((state) => state.editorFontSize)

  const hostRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    let cancelled = false
    const view = new EditorView({
      parent: host,
      state: EditorState.create({
        doc: modified,
        extensions: [
          readOnlyExtensions(Math.max(fontSize - 1, 10), true, false),
          unifiedMergeView({
            original,
            gutter: true,
            mergeControls: false,
            collapseUnchanged: { margin: 3, minSize: 6 }
          })
        ]
      })
    })
    void loadLanguage(path).then((language) => {
      if (!cancelled && language) view.dispatch({ effects: languageCompartment.reconfigure(language) })
    })
    return () => {
      cancelled = true
      view.destroy()
    }
  }, [path, original, modified, fontSize])

  return <div ref={hostRef} className={cn('max-h-96 overflow-auto select-text', className)} />
}
