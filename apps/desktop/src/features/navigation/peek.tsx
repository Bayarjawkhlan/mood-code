import { StateEffect, StateField } from '@codemirror/state'
import { Decoration, EditorView, WidgetType } from '@codemirror/view'
import type { DecorationSet } from '@codemirror/view'
import { msg, t } from '@lingui/core/macro'
import { toast } from 'sonner'
import { closePeekGroup } from '@/features/editor/buffers'
import { viewOf } from '@/features/editor/view'
import { sayAt } from '@/features/language-server/extensions'
import { renderInto } from '@/features/language-server/render'
import type { DefinitionTarget } from '@/features/language-server/types'
import { registerCommands } from '@/features/shortcuts/store'
import { keys } from '@/features/shortcuts/utils'
import { PeekPanel } from './components/peek-panel'
import { definitionsOf, originAt } from './lookup'

type Peek = { pos: number; id: number; targets: ReadonlyArray<DefinitionTarget> }

const setPeek = StateEffect.define<Peek | null>()

const HEIGHT = 288

let peekCount = 0

class PeekWidget extends WidgetType {
  constructor(readonly peek: Peek) {
    super()
  }

  eq(other: PeekWidget) {
    return other.peek.id === this.peek.id
  }

  get estimatedHeight() {
    return HEIGHT
  }

  // Keys and clicks inside belong to the editor in there, not to the one around it.
  ignoreEvent() {
    return true
  }

  toDOM(view: EditorView) {
    const dom = document.createElement('div')
    dom.className = 'cm-peek'
    dom.dataset.peek = String(this.peek.id)
    dom.contentEditable = 'false'
    dom.style.height = `${HEIGHT}px`
    const { id, targets } = this.peek
    const fit = () => {
      const gutters = view.scrollDOM.querySelector<HTMLElement>(':scope > .cm-gutters')?.offsetWidth ?? 0
      dom.style.left = `${gutters}px`
      dom.style.width = `${view.scrollDOM.clientWidth - gutters}px`
    }
    const observer = new ResizeObserver(fit)
    observer.observe(view.scrollDOM)
    fit()
    const unmount = renderInto(
      dom,
      <PeekPanel id={id} targets={targets} onClose={() => closePeek(view)} onGone={() => hidePeek(view)} />
    )
    cleanups.set(dom, () => {
      observer.disconnect()
      unmount()
      // Also when its line scrolls far away or its tab closes, so no file stays loaded for it.
      queueMicrotask(() => closePeekGroup(id))
    })
    return dom
  }

  destroy(dom: HTMLElement) {
    cleanups.get(dom)?.()
    cleanups.delete(dom)
  }
}

const cleanups = new WeakMap<HTMLElement, () => void>()

const decorationsOf = (peek: Peek | null): DecorationSet =>
  peek
    ? Decoration.set([Decoration.widget({ widget: new PeekWidget(peek), block: true, side: 1 }).range(peek.pos)])
    : Decoration.none

const peekField = StateField.define<{ peek: Peek | null; decorations: DecorationSet }>({
  create: () => ({ peek: null, decorations: Decoration.none }),
  update: (value, transaction) => {
    for (const effect of transaction.effects) {
      if (effect.is(setPeek)) return { peek: effect.value, decorations: decorationsOf(effect.value) }
    }
    if (!value.peek || !transaction.docChanged) return value
    return { peek: value.peek, decorations: value.decorations.map(transaction.changes) }
  },
  provide: (field) => EditorView.decorations.from(field, ({ decorations }) => decorations)
})

const theme = EditorView.theme({
  '.cm-peek': {
    position: 'sticky',
    boxSizing: 'border-box',
    borderTop: '1px solid var(--ring)',
    borderBottom: '1px solid var(--ring)',
    backgroundColor: 'var(--background)',
    fontFamily: 'var(--font-sans)',
    whiteSpace: 'normal',
    cursor: 'default'
  }
})

const peekIn = (view: EditorView) => view.state.field(peekField, false)?.peek ?? null

const hidePeek = (view: EditorView) => view.dispatch({ effects: setPeek.of(null) })

const closePeek = (view: EditorView) => {
  hidePeek(view)
  view.focus()
}

const outerView = (target: Element | null) => {
  const host = target?.closest('[data-peek]')?.parentElement?.closest<HTMLElement>('.cm-editor')
  return host ? EditorView.findFromDOM(host) : null
}

export const closePeekAround = (target: Element | null) => {
  const view = outerView(target)
  if (view) closePeek(view)
  return view !== null
}

const peekDefinition = async (view: EditorView) => {
  const pos = view.state.selection.main.head
  if (peekIn(view)) {
    closePeek(view)
    return
  }
  const origin = originAt(view, pos)
  if (!origin) return
  let targets: ReadonlyArray<DefinitionTarget>
  try {
    targets = await definitionsOf(origin)
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    toast.error(t`Could not find the definition: ${reason}`)
    return
  }
  if (targets.length === 0) {
    sayAt(view, pos, t`No definition found`)
    return
  }
  const line = view.state.doc.lineAt(Math.min(pos, view.state.doc.length))
  const peek = { pos: line.to, id: ++peekCount, targets }
  const hasField = view.state.field(peekField, false) !== undefined
  view.dispatch({ effects: [...(hasField ? [] : [StateEffect.appendConfig.of([peekField, theme])]), setPeek.of(peek)] })
  // The panel has to be measured before it can be brought into sight.
  requestAnimationFrame(() =>
    view.dispatch({ effects: EditorView.scrollIntoView(line.from, { y: 'nearest', yMargin: 40 }) })
  )
}

registerCommands([
  {
    id: 'editor.peekDefinition',
    title: msg`Peek definition`,
    category: 'Editor',
    defaultKeys: keys('Alt+F12'),
    when: 'editor',
    run: ({ target }) => {
      // Inside an open one the key closes it, as pressing it twice does.
      if (closePeekAround(target)) return
      const view = viewOf(target)
      if (view) void peekDefinition(view)
    }
  }
])

export const peekAtCursor = (view: EditorView) => void peekDefinition(view)
