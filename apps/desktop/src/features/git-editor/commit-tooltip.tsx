import { StateEffect, StateField } from '@codemirror/state'
import type { Extension } from '@codemirror/state'
import { showTooltip } from '@codemirror/view'
import type { EditorView, Tooltip } from '@codemirror/view'
import { renderInto } from '@/features/language-server/render'
import type { GitBlamedCommit } from '@/lib/ipc'
import { CommitCard } from './components/commit-card'

const CLOSE_MS = 250

type Card = { commit: GitBlamedCommit; root: string; path: string; hasFocus: boolean }

const setCard = StateEffect.define<Tooltip | null>()

const cardField = StateField.define<Tooltip | null>({
  create: () => null,
  update: (value, transaction) => {
    for (const effect of transaction.effects) if (effect.is(setCard)) return effect.value
    // It speaks of a line that may have moved or gone.
    return transaction.docChanged ? null : value
  },
  provide: (field) => showTooltip.from(field)
})

const closing = new WeakMap<EditorView, ReturnType<typeof setTimeout>>()

export const keepCard = (view: EditorView) => clearTimeout(closing.get(view))

const closeCard = (view: EditorView) => {
  keepCard(view)
  if (!view.state.field(cardField, false)) return
  view.dispatch({ effects: setCard.of(null) })
}

// The pointer may be on its way from the text to the card.
export const closeCardSoon = (view: EditorView) => {
  keepCard(view)
  closing.set(
    view,
    setTimeout(() => closeCard(view), CLOSE_MS)
  )
}

export const openCard = (view: EditorView, pos: number, { commit, root, path, hasFocus }: Card) => {
  keepCard(view)
  const tooltip: Tooltip = {
    pos,
    above: true,
    create: () => {
      const dom = document.createElement('div')
      dom.className = 'cm-commitCard'
      const close = () => {
        const isInside = dom.contains(document.activeElement)
        closeCard(view)
        if (isInside) view.focus()
      }
      const unmount = renderInto(
        dom,
        <CommitCard commit={commit} root={root} path={path} hasFocus={hasFocus} onClose={close} />
      )
      const handleEnter = () => keepCard(view)
      const handleLeave = () => {
        if (!dom.contains(document.activeElement)) closeCardSoon(view)
      }
      dom.addEventListener('mouseenter', handleEnter)
      dom.addEventListener('mouseleave', handleLeave)
      return { dom, destroy: unmount }
    }
  }
  view.dispatch({ effects: setCard.of(tooltip) })
}

export const commitTooltip: Extension = cardField
