import { RangeSetBuilder, StateEffect } from '@codemirror/state'
import type { Extension } from '@codemirror/state'
import { Decoration, ViewPlugin } from '@codemirror/view'
import type { DecorationSet, EditorView, ViewUpdate } from '@codemirror/view'
import { highlightTree } from '@lezer/highlight'
import { highlightStyle } from '@/features/editor/extensions'
import { indexAt } from './excerpts'
import { shownIn } from './state'
import type { Syntax } from './syntax'

// While the user types, and in the time between two keys.
const BUDGET_MS = 5
const LATER_BUDGET_MS = 12

export const recolor = StateEffect.define<null>()

const marks = new Map<string, Decoration>()

const markFor = (classes: string) => {
  const known = marks.get(classes) ?? Decoration.mark({ class: classes })
  marks.set(classes, known)
  return known
}

class Coloring {
  decorations: DecorationSet = Decoration.none
  timer: ReturnType<typeof setTimeout> | undefined

  constructor(
    readonly view: EditorView,
    readonly syntax: Syntax
  ) {
    this.color(BUDGET_MS)
  }

  update(update: ViewUpdate) {
    const isAsked = update.transactions.some((transaction) => transaction.effects.some((effect) => effect.is(recolor)))
    if (update.docChanged) this.decorations = this.decorations.map(update.changes)
    const isMoved = shownIn(update.startState).excerpts !== shownIn(update.state).excerpts
    if (update.docChanged || update.viewportChanged || isMoved || isAsked)
      this.color(isAsked ? LATER_BUDGET_MS : BUDGET_MS)
  }

  color(budget: number) {
    const { from, to } = this.view.viewport
    const { list } = shownIn(this.view.state).excerpts
    const builder = new RangeSetBuilder<Decoration>()
    const deadline = performance.now() + budget
    let isWaiting = false
    for (let index = indexAt(list, from); index < list.length; index++) {
      const excerpt = list[index]
      if (!excerpt || excerpt.at > to) break
      const { path, at } = excerpt
      const shift = at - excerpt.from
      const [first, last] = [Math.max(from, at) - shift, Math.min(to, excerpt.end) - shift]
      const tree = this.syntax.treeOf(path, last, Math.max(deadline - performance.now(), 0.1))
      if (tree === undefined) isWaiting = true
      else if (tree)
        highlightTree(
          tree,
          highlightStyle,
          (start, end, classes) => {
            const [low, high] = [Math.max(start, first), Math.min(end, last)]
            if (low < high) builder.add(low + shift, high + shift, markFor(classes))
          },
          first,
          last
        )
    }
    clearTimeout(this.timer)
    // The colors from before move with the text until every file on screen is read.
    if (!isWaiting || this.decorations.size === 0) this.decorations = builder.finish()
    if (isWaiting) this.timer = setTimeout(() => this.view.dispatch({ effects: recolor.of(null) }))
  }

  destroy() {
    clearTimeout(this.timer)
  }
}

export const coloring = (syntax: Syntax): Extension =>
  ViewPlugin.define((view) => new Coloring(view, syntax), { decorations: (plugin) => plugin.decorations })
