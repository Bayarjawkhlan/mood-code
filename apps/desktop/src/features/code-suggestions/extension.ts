import { Prec, Transaction } from '@codemirror/state'
import type { Extension } from '@codemirror/state'
import { EditorView, ViewPlugin } from '@codemirror/view'
import type { ViewUpdate } from '@codemirror/view'
import { t } from '@lingui/core/macro'
import { sayAt } from '@/features/language-server/extensions'
import { useSettings } from '@/features/settings/store'
import type { Settings } from '@/features/settings/types'
import { isFillingSnippet } from '@/features/snippets/session'
import { useWorkspace } from '@/features/workspace/store'
import { ipc } from '@/lib/ipc'
import type { SuggestionAnswer, SuggestionSetup } from '@/lib/ipc'
import { AFTER_MAX, BEFORE_MAX, PAUSE_MS } from './constants'
import { afterAnswer, afterGivingUp, whyNot } from './rules'
import type { AskedBy } from './rules'
import { isSetUp, setupOf } from './setup'
import { acceptance, hasOneCursor, showSuggestion, shownSuggestion } from './state'
import { useCodeSuggestions } from './store'
import { endOf, startOf } from './suggestion'
import { failureText, hasNewSetup, heldBackText, offFoldersFor, offProjectOf, whyNotText } from './utils'

// Enter has the bare event. Pasted and moved text has a longer one and is no typing.
const isTyped = (transaction: Transaction) =>
  transaction.docChanged &&
  (transaction.isUserEvent('input.type') ||
    transaction.isUserEvent('input.complete') ||
    transaction.annotation(Transaction.userEvent) === 'input')

const hasNewSwitches = (settings: Settings, previous: Settings) =>
  settings.codeSuggestions !== previous.codeSuggestions ||
  settings.codeSuggestionsAutomatic !== previous.codeSuggestionsAutomatic ||
  hasNewSetup(settings, previous)

const replyText = (answer: SuggestionAnswer, { provider }: SuggestionSetup) => {
  switch (answer.type) {
    case 'nothing':
      return t`No suggestion here`
    case 'heldBack':
      return heldBackText(answer.why)
    case 'failed':
      return failureText(answer.failure, provider)
    case 'text':
    case 'cancelled':
      return null
  }
}

let lastId = 0

const askers = new WeakMap<EditorView, Asker>()

// Two editors can be open side by side, and only one request runs at a time.
let stopLatest: (() => void) | null = null

class Asker {
  private timer: ReturnType<typeof setTimeout> | undefined
  private running: { id: number; startedAt: number } | null = null
  private readonly unsubscribe: Array<() => void>

  constructor(
    private readonly view: EditorView,
    private readonly path: string
  ) {
    askers.set(view, this)
    this.unsubscribe = [
      useSettings.subscribe((state, previous) => {
        if (hasNewSwitches(state, previous)) this.clear()
      }),
      useWorkspace.subscribe((state, previous) => {
        if (state.projects !== previous.projects && offProjectOf(this.path)) this.clear()
      })
    ]
    // The state of a file left with a suggestion still holds it, and a plugin may not dispatch while it is set up.
    queueMicrotask(() => {
      if (askers.get(view) === this) this.hide()
    })
  }

  update(update: ViewUpdate) {
    if (!update.docChanged && update.startState.selection.eq(update.state.selection)) return
    this.stop()
    if (update.state.field(shownSuggestion) || !update.transactions.some(isTyped)) return
    this.timer = setTimeout(() => {
      if (this.view.hasFocus) this.ask('pause')
    }, PAUSE_MS)
  }

  ask(by: AskedBy) {
    const { state } = this.view
    const settings = useSettings.getState()
    const { keys, health } = useCodeSuggestions.getState()
    const setup = setupOf(settings)
    const why = whyNot(by, {
      isOn: settings.codeSuggestions,
      isAutomatic: settings.codeSuggestionsAutomatic,
      isProjectOff: offProjectOf(this.path) !== null,
      isSetUp: isSetUp(settings, keys),
      isReadOnly: state.readOnly,
      isComposing: this.view.compositionStarted,
      isInSnippet: isFillingSnippet(state),
      hasOneCursor: hasOneCursor(state),
      health,
      now: Date.now()
    })
    if (why !== null || !setup) {
      if (by === 'person' && why !== null) this.say(whyNotText(why))
      return
    }
    stopLatest?.()
    this.stop()
    stopLatest = this.stop
    void this.request(by, setup)
  }

  private async request(by: AskedBy, setup: SuggestionSetup) {
    const { state } = this.view
    const pos = state.selection.main.head
    // One more than is sent shows whether anything is cut.
    const before = endOf(state.sliceDoc(Math.max(0, pos - BEFORE_MAX - 1), pos), BEFORE_MAX)
    const after = startOf(state.sliceDoc(pos, pos + AFTER_MAX + 1), AFTER_MAX)
    const id = ++lastId
    this.running = { id, startedAt: performance.now() }
    let answer: SuggestionAnswer
    try {
      answer = await ipc.codeSuggestionAsk(id, {
        setup,
        path: this.path,
        before,
        after,
        offFolders: offFoldersFor(this.path)
      })
    } catch (error) {
      console.error('Could not ask for a suggestion', error)
      if (this.running?.id === id) this.running = null
      return
    }
    // Every edit, cursor move and switch of the file stops the request, so one still running fits the text.
    if (this.running?.id !== id) return
    this.running = null
    useCodeSuggestions.getState().setHealth((health) => afterAnswer(health, answer, this.path, Date.now()))
    if (answer.type === 'text') {
      const text = answer.text.replace(/\r\n?/g, '\n')
      if (text !== '') this.view.dispatch({ effects: showSuggestion.of({ pos, text }) })
    } else if (by === 'person') this.say(replyText(answer, setup))
  }

  private readonly stop = () => {
    clearTimeout(this.timer)
    if (!this.running) return
    const { id, startedAt } = this.running
    this.running = null
    const waited = performance.now() - startedAt
    useCodeSuggestions.getState().setHealth((health) => afterGivingUp(health, waited))
    ipc.codeSuggestionCancel(id).catch((error: unknown) => console.error('Could not cancel a suggestion', error))
  }

  private clear() {
    this.stop()
    this.hide()
  }

  private hide() {
    if (this.view.state.field(shownSuggestion, false)) this.view.dispatch({ effects: showSuggestion.of(null) })
  }

  private say(text: string | null) {
    if (text !== null) sayAt(this.view, this.view.state.selection.main.head, text)
  }

  destroy() {
    this.stop()
    for (const stop of this.unsubscribe) stop()
    if (askers.get(this.view) === this) askers.delete(this.view)
    if (stopLatest === this.stop) stopLatest = null
  }
}

export const askForSuggestion = (view: EditorView) => askers.get(view)?.ask('person')

const accept = (view: EditorView, part: 'all' | 'word') => {
  const spec = acceptance(view.state, part)
  if (spec) view.dispatch(spec)
  return spec !== null
}

const dismiss = (view: EditorView) => {
  if (!view.state.field(shownSuggestion, false)) return false
  view.dispatch({ effects: showSuggestion.of(null) })
  return true
}

// Not a keymap: every keymap runs after the handler that closes the signature hint on Escape.
const keys = Prec.highest(
  EditorView.domEventHandlers({
    keydown: (event, view) => {
      if (event.isComposing || event.keyCode === 229 || event.shiftKey || event.ctrlKey || event.metaKey) return false
      if (event.altKey) return event.key === 'ArrowRight' && accept(view, 'word')
      if (event.key === 'Tab') return accept(view, 'all')
      return event.key === 'Escape' && dismiss(view)
    }
  })
)

const theme = EditorView.theme({ '.cm-code-suggestion': { color: 'var(--muted-foreground)' } })

export const suggestionFeatures = (path: string): Extension => [
  shownSuggestion,
  ViewPlugin.define((view) => new Asker(view, path)),
  keys,
  theme
]
