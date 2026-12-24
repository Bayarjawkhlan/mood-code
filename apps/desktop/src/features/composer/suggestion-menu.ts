import { Prec, StateEffect, StateField } from '@codemirror/state'
import type { Extension } from '@codemirror/state'
import { EditorView, ViewPlugin, keymap, showTooltip } from '@codemirror/view'
import type { Tooltip, TooltipView } from '@codemirror/view'
import { t } from '@lingui/core/macro'
import { sameKey } from '@/features/suggested-prompts/plain-text'
import type { OfferPrompts, PromptOffer } from '@/features/suggested-prompts/types'

const PREVIEW_CHARS = 200
const TAB_LEAVES_MS = 2000

type Menu = PromptOffer & { id: string; selected: number }

const show = StateEffect.define<PromptOffer | null>()
const select = StateEffect.define<number>()

const optionId = (menu: Menu, index: number) => `${menu.id}-${index}`

// The marked prompt stays marked when the agent's guess comes in above it, also when that pushes it off the end.
export const withOffer = (menu: Menu | null, { prompts, isThinking }: PromptOffer): Menu => {
  const id = menu?.id ?? `prompts-${crypto.randomUUID()}`
  const marked = menu?.prompts[menu.selected]
  if (marked === undefined) return { id, prompts, isThinking, selected: 0 }
  const at = prompts.findIndex((prompt) => sameKey(prompt) === sameKey(marked))
  if (at >= 0) return { id, prompts, isThinking, selected: at }
  return { id, prompts: [...prompts.slice(0, -1), marked], isThinking, selected: Math.max(0, prompts.length - 1) }
}

const labelled = (className: string, text: string) => {
  const element = document.createElement('div')
  element.className = className
  element.textContent = text
  return element
}

const promptRow = (view: EditorView, menu: Menu, prompt: string, index: number) => {
  const row = document.createElement('li')
  row.id = optionId(menu, index)
  row.setAttribute('role', 'option')
  if (index === menu.selected) row.setAttribute('aria-selected', 'true')
  row.append(labelled('cm-suggestion', prompt.slice(0, PREVIEW_CHARS).replace(/\s+/g, ' ')))
  row.addEventListener('click', () => insertPrompt(view, prompt))
  return row
}

const menuView = (view: EditorView): TooltipView => {
  const dom = document.createElement('div')
  dom.className = 'cm-tooltip-autocomplete'
  // The message box keeps the focus.
  dom.addEventListener('mousedown', (event) => event.preventDefault())
  const render = (menu: Menu | null) => {
    if (menu === null) return
    const thinking = labelled('cm-suggestions-thinking', t`Thinking of a prompt…`)
    // A live region that comes with its text is often not read out, so the composer keeps one in the page.
    thinking.setAttribute('aria-hidden', 'true')
    const list = document.createElement('ul')
    list.id = menu.id
    list.setAttribute('role', 'listbox')
    list.setAttribute('aria-label', t`Suggested prompts`)
    list.append(...menu.prompts.map((prompt, index) => promptRow(view, menu, prompt, index)))
    dom.replaceChildren(...(menu.isThinking ? [thinking] : []), ...(menu.prompts.length > 0 ? [list] : []))
    dom.querySelector('[aria-selected]')?.scrollIntoView({ block: 'nearest' })
  }
  render(view.state.field(menuField))
  return {
    dom,
    update: ({ startState, state }) => {
      if (startState.field(menuField) !== state.field(menuField)) render(state.field(menuField))
    }
  }
}

const MENU_TOOLTIP: Tooltip = { pos: 0, above: true, create: menuView }

const menuField: StateField<Menu | null> = StateField.define<Menu | null>({
  create: () => null,
  update: (value, transaction) => {
    let menu = transaction.docChanged ? null : value
    for (const effect of transaction.effects) {
      if (effect.is(show)) menu = effect.value && withOffer(menu, effect.value)
      if (effect.is(select) && menu) menu = { ...menu, selected: effect.value }
    }
    return menu
  },
  provide: (field) => [
    showTooltip.from(field, (menu) => menu && MENU_TOOLTIP),
    EditorView.contentAttributes.from(field, (menu): Record<string, string> => {
      if (menu === null || menu.prompts.length === 0) return {}
      return {
        'aria-haspopup': 'listbox',
        'aria-controls': menu.id,
        'aria-activedescendant': optionId(menu, menu.selected)
      }
    })
  ]
})

const insertPrompt = (view: EditorView, prompt: string) =>
  view.dispatch({
    changes: { from: 0, to: view.state.doc.length, insert: prompt },
    selection: { anchor: prompt.length },
    scrollIntoView: true,
    userEvent: 'input.complete'
  })

export const closeSuggestions = (view: EditorView) => {
  if (view.state.field(menuField) !== null) view.dispatch({ effects: show.of(null) })
}

const whenOpen = (run: (view: EditorView, menu: Menu) => void) => (view: EditorView) => {
  const menu = view.state.field(menuField)
  if (menu === null) return false
  run(view, menu)
  return true
}

const accept = whenOpen((view, menu) => {
  const prompt = menu.prompts[menu.selected]
  if (prompt !== undefined) insertPrompt(view, prompt)
})

const move = (step: number) =>
  whenOpen((view, { selected, prompts }) => {
    if (prompts.length > 0) view.dispatch({ effects: select.of((selected + step + prompts.length) % prompts.length) })
  })

const menuKeys = Prec.highest(
  keymap.of([
    { key: 'Tab', run: accept },
    { key: 'Enter', run: accept },
    { key: 'ArrowDown', run: move(1) },
    { key: 'ArrowUp', run: move(-1) },
    {
      key: 'Escape',
      run: whenOpen((view) => {
        closeSuggestions(view)
        // Without this a keyboard user could only leave the message box backwards.
        view.setTabFocusMode(TAB_LEAVES_MS)
      })
    }
  ])
)

export const suggestionMenu = (getOffer: () => OfferPrompts | null, onThinking: (isThinking: boolean) => void) => {
  let stop = () => {}
  const end = () => {
    stop()
    stop = () => {}
  }

  const open = (view: EditorView) => {
    const offer = getOffer()
    if (!offer || view.state.doc.length > 0 || view.compositionStarted) return false
    let isShown = true
    const offered = offer((next) => {
      if (isShown) view.dispatch({ effects: show.of(next.isThinking || next.prompts.length > 0 ? next : null) })
    })
    if (offered === null) return false
    stop = () => {
      isShown = false
      offered.stop()
    }
    view.dispatch({ effects: show.of(offered) })
    return true
  }

  const extension: Extension = [
    menuField,
    menuKeys,
    EditorView.domEventHandlers({ blur: (_event, view) => closeSuggestions(view) }),
    ViewPlugin.define(() => ({
      update: ({ startState, state }) => {
        const before = startState.field(menuField)
        const menu = state.field(menuField)
        if (before?.isThinking !== menu?.isThinking) onThinking(menu?.isThinking ?? false)
        if (before !== null && menu === null) end()
      },
      destroy: end
    }))
  ]
  return { open, extension }
}
