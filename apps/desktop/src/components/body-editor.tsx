import { autocompletion } from '@codemirror/autocomplete'
import type { CompletionSource } from '@codemirror/autocomplete'
import { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { useEffect, useLayoutEffect, useRef } from 'react'
import { languageCompartment, loadLanguage, plainEditorExtensions } from '@/features/editor/utils'
import { useSettings } from '@/features/settings/store'

type BodyEditorProps = {
  initial: string
  label: string
  onChange: (text: string) => void
  // Read once, when the editor opens.
  completion?: CompletionSource
}

export const BodyEditor = ({ initial, label, onChange, completion }: BodyEditorProps) => {
  const fontSize = useSettings((state) => state.editorFontSize)

  const hostRef = useRef<HTMLDivElement>(null)
  const onChangeRef = useRef(onChange)
  const initialRef = useRef(initial)
  const fontSizeRef = useRef(fontSize)
  const completionRef = useRef(completion)

  useLayoutEffect(() => {
    onChangeRef.current = onChange
  })

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    let isCurrent = true
    const view = new EditorView({
      parent: host,
      state: EditorState.create({
        doc: initialRef.current,
        extensions: [
          plainEditorExtensions(fontSizeRef.current, true, (update) =>
            onChangeRef.current(update.state.doc.toString())
          ),
          completionRef.current ? autocompletion({ override: [completionRef.current], icons: false }) : [],
          EditorView.contentAttributes.of({ 'aria-label': label })
        ]
      })
    })
    void loadLanguage('note.md').then((language) => {
      if (isCurrent && language) view.dispatch({ effects: languageCompartment.reconfigure(language) })
    })
    return () => {
      isCurrent = false
      view.destroy()
    }
  }, [label])

  return <div ref={hostRef} className='min-h-0 flex-1 overflow-hidden [&_.cm-editor]:h-full' />
}
