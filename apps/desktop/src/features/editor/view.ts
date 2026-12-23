import { EditorView } from '@codemirror/view'
import { useEditor } from './store'

// The editor around an element, else the one in front of the focused group.
export const viewOf = (target: Element | null) => {
  const group = useEditor.getState().focusedGroupId
  const host =
    target?.closest<HTMLElement>('.cm-editor') ??
    document.querySelector<HTMLElement>(`[data-editor-group="${group}"] .cm-editor`)
  return host ? EditorView.findFromDOM(host) : null
}
