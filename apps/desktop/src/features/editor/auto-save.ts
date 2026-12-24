import { isComposingIn } from '@/features/excerpts/views'
import { useSettings } from '@/features/settings/store'
import { focusedDoc, isComposing as isComposingInFile, onEdit, onMove, saveDoc } from './buffers'
import { useEditor } from './store'
import { openDocuments } from './tabs'

const DELAY_MS = 1000

const timers = new Map<string, ReturnType<typeof setTimeout>>()

const isComposing = (docId: string) => isComposingInFile(docId) || isComposingIn(docId)

const mode = () => useSettings.getState().autoSave

const saveSoon = (docId: string) => {
  clearTimeout(timers.get(docId))
  const save = () => {
    timers.delete(docId)
    if (mode() !== 'delay' || useEditor.getState().diskChanges[docId]) return
    // A half typed word of an input method is not text yet.
    if (isComposing(docId)) saveSoon(docId)
    else void saveDoc(docId, 'typing')
  }
  timers.set(docId, setTimeout(save, DELAY_MS))
}

const stopWaiting = (docId: string) => {
  clearTimeout(timers.get(docId))
  timers.delete(docId)
}

let lastDoc: string | null = null
let lastExcerpts: string | null = null

const isShownWithFocus = (docId: string) => document.hasFocus() && focusedDoc() === docId

const saveLeft = (docId: string) => {
  stopWaiting(docId)
  if (!isComposing(docId)) {
    void saveDoc(docId, 'left')
    return
  }
  // Formatting would break the word, so the save comes after it, unless the user is back by then.
  const saveAfterWord = () => {
    timers.delete(docId)
    if (mode() !== 'off' && !isShownWithFocus(docId)) saveLeft(docId)
  }
  timers.set(docId, setTimeout(saveAfterWord, DELAY_MS))
}

const leave = () => {
  if (mode() === 'off') return
  if (lastDoc !== null) saveLeft(lastDoc)
  if (lastExcerpts === null) return
  const { dirty, groups } = useEditor.getState()
  const tabs = groups.flatMap((group) => group.tabs).filter((tab) => tab.id === lastExcerpts)
  for (const { id } of openDocuments([{ tabs }])) if (dirty[id]) saveLeft(id)
}

const focusedExcerpts = () => document.activeElement?.closest<HTMLElement>('[data-excerpts]')?.dataset.excerpts ?? null

const noteFocus = () => {
  // A menu over the text gives the focus back, so the file is not left yet.
  if (document.activeElement?.closest('[role="menu"], [role="dialog"]')) return
  const docId = focusedDoc()
  const excerpts = focusedExcerpts()
  if (docId === lastDoc && excerpts === lastExcerpts) return
  leave()
  lastDoc = docId
  lastExcerpts = excerpts
}

export const startAutoSave = () => {
  onEdit((docId, isUnsaved) => {
    if (!isUnsaved) stopWaiting(docId)
    else if (mode() === 'delay') saveSoon(docId)
  })
  let timer: ReturnType<typeof setTimeout> | undefined
  // The focus is nowhere while it moves from one part to the next.
  const check = () => {
    clearTimeout(timer)
    timer = setTimeout(noteFocus)
  }
  document.addEventListener('focusin', check)
  document.addEventListener('focusout', check)
  // Another tab shows in the same view, which keeps the focus.
  onMove(check)
  window.addEventListener('blur', leave)
  useSettings.subscribe((state, previous) => {
    if (state.autoSave !== 'delay' || previous.autoSave === 'delay') return
    for (const [docId, isDirty] of Object.entries(useEditor.getState().dirty)) if (isDirty) saveSoon(docId)
  })
}
