import type { EditorView } from '@codemirror/view'

// A block in the text is as wide as the longest line, so it is fitted to what is on screen.
export const fitToView = (view: EditorView, dom: HTMLElement) => {
  const fit = () => {
    const gutters = view.scrollDOM.querySelector<HTMLElement>(':scope > .cm-gutters')?.offsetWidth ?? 0
    dom.style.left = `${gutters}px`
    dom.style.width = `${view.scrollDOM.clientWidth - gutters}px`
  }
  const observer = new ResizeObserver(() => {
    fit()
    view.requestMeasure()
  })
  observer.observe(view.scrollDOM)
  observer.observe(dom)
  fit()
  return () => observer.disconnect()
}
