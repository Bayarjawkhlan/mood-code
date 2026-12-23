import { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { useEffect, useLayoutEffect, useRef } from 'react'
import { languageCompartment, loadLanguage, plainEditorExtensions } from '@/features/editor/extensions'
import { useSettings } from '@/features/settings/store'

type CodeEditorProps = { path: string; initial: string; onChange: (text: string) => void }

export const CodeEditor = ({ path, initial, onChange }: CodeEditorProps) => {
  const fontSize = useSettings((state) => state.editorFontSize)

  const hostRef = useRef<HTMLDivElement>(null)
  const onChangeRef = useRef(onChange)
  const initialRef = useRef(initial)
  const fontSizeRef = useRef(fontSize)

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
          plainEditorExtensions(
            fontSizeRef.current,
            true,
            (update) => onChangeRef.current(update.state.doc.toString()),
            true
          ),
          EditorView.contentAttributes.of({ 'aria-label': path })
        ]
      })
    })
    void loadLanguage(path).then((language) => {
      if (isCurrent && language) view.dispatch({ effects: languageCompartment.reconfigure(language) })
    })
    return () => {
      isCurrent = false
      view.destroy()
    }
  }, [path])

  return <div ref={hostRef} className='min-h-0 flex-1 overflow-hidden [&_.cm-editor]:h-full' />
}
