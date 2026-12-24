import { EditorState, Transaction } from '@codemirror/state'
import type { Extension } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { useEffect, useImperativeHandle, useLayoutEffect, useRef } from 'react'
import type { Ref } from 'react'
import { changesBetween } from '@/features/editor/changes'
import { languageCompartment, loadLanguage, plainEditorExtensions } from '@/features/editor/extensions'
import { useSettings } from '@/features/settings/store'

export type BodyEditorHandle = { replace: (text: string) => void }

type BodyEditorProps = {
  ref?: Ref<BodyEditorHandle>
  initial: string
  label: string
  onChange: (text: string) => void
  // The name of a CodeMirror language, or null for plain text.
  language?: string | null
  // Read once, when the editor opens.
  extension?: Extension
}

export const BodyEditor = ({ ref, initial, label, onChange, language = 'Markdown', extension }: BodyEditorProps) => {
  const fontSize = useSettings((state) => state.editorFontSize)

  const hostRef = useRef<HTMLDivElement>(null)
  const viewRef = useRef<EditorView>(null)
  const onChangeRef = useRef(onChange)
  const initialRef = useRef(initial)
  const fontSizeRef = useRef(fontSize)
  const extensionRef = useRef(extension)

  useLayoutEffect(() => {
    onChangeRef.current = onChange
  })

  useImperativeHandle(
    ref,
    () => ({
      replace: (text) => {
        const view = viewRef.current
        view?.dispatch({
          changes: changesBetween(view.state.doc.toString(), text),
          annotations: Transaction.addToHistory.of(false)
        })
      }
    }),
    []
  )

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    const view = new EditorView({
      parent: host,
      state: EditorState.create({
        doc: initialRef.current,
        extensions: [
          plainEditorExtensions(fontSizeRef.current, true, (update) =>
            onChangeRef.current(update.state.doc.toString())
          ),
          extensionRef.current ?? [],
          EditorView.contentAttributes.of({ 'aria-label': label })
        ]
      })
    })
    viewRef.current = view
    return () => {
      viewRef.current = null
      view.destroy()
    }
  }, [label])

  useEffect(() => {
    let isCurrent = true
    const show = async () => {
      const support = language === null ? null : await loadLanguage('', language)
      if (isCurrent) viewRef.current?.dispatch({ effects: languageCompartment.reconfigure(support ?? []) })
    }
    show().catch((error: unknown) => console.error('Could not load the language', error))
    return () => {
      isCurrent = false
    }
  }, [label, language])

  return <div ref={hostRef} className='min-h-0 flex-1 overflow-hidden [&_.cm-editor]:h-full' />
}
