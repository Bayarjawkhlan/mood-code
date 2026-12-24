import type { EditorView } from '@codemirror/view'
import { msg, t } from '@lingui/core/macro'
import { toast } from 'sonner'
import { onDocChange, revealInFile, unsavedTexts } from '@/features/editor/buffers'
import { viewOf } from '@/features/editor/view'
import { sayAt } from '@/features/language-server/extensions'
import type { DefinitionTarget } from '@/features/language-server/types'
import { locationsAt } from '@/features/language-server/utils'
import { useSearch } from '@/features/search/store'
import type { PlacesKind } from '@/features/search/types'
import { useLayout } from '@/features/shell/store'
import { registerCommands } from '@/features/shortcuts/store'
import type { Command } from '@/features/shortcuts/types'
import { keys } from '@/features/shortcuts/utils'
import { ipc } from '@/lib/ipc'
import type { PlaceRange } from '@/lib/ipc'
import { originAt } from './lookup'
import type { Origin } from './lookup'

const CAPABILITIES = {
  references: 'referencesProvider',
  implementations: 'implementationProvider',
  typeDefinitions: 'typeDefinitionProvider'
} as const satisfies Record<PlacesKind, string>

let asked = 0

// What the list was made for. It moves with the text, so the list can be made again.
let source: (Origin & { kind: PlacesKind }) | null = null

onDocChange((path, changes) => {
  if (source?.path === path) source = { ...source, pos: changes.mapPos(Math.min(source.pos, changes.length), 1) }
})

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

const readPlaces = (targets: ReadonlyArray<DefinitionTarget>) => {
  const ranges = new Map<string, Array<PlaceRange>>()
  for (const { path, range } of targets) ranges.set(path, [...(ranges.get(path) ?? []), range])
  const texts = unsavedTexts().filter(({ path }) => ranges.has(path))
  return ipc.placesRead(
    [...ranges].map(([path, own]) => ({ path, ranges: own })),
    texts.map(({ path, text }) => ({ path, text }))
  )
}

const openTarget = ({ path, range: { start, end } }: DefinitionTarget) =>
  revealInFile(
    path,
    {
      line: start.line + 1,
      column: start.character,
      length: start.line === end.line ? end.character - start.character : 0
    },
    { isPreview: true }
  )

const nothingFound = (kind: PlacesKind) => {
  switch (kind) {
    case 'references':
      return t`No references found`
    case 'implementations':
      return t`No implementations found`
    case 'typeDefinitions':
      return t`No type definition found`
  }
}

// The text itself still says where a word is used, whatever the language.
const searchText = (word: string) => {
  const search = useSearch.getState()
  useSearch.setState({ options: { ...search.options, matchCase: true, wholeWord: true, isRegex: false } })
  search.setShowReplace(false)
  search.requestFocus(word)
  useLayout.getState().showRightSidebar('search')
  toast.info(t`No language server answers for this file, so these are all places with the same word.`)
}

const list = async (view: EditorView | null, kind: PlacesKind, origin: Origin) => {
  const id = ++asked
  const isCurrent = () => id === asked
  try {
    const targets = await locationsAt(CAPABILITIES[kind], origin.path, origin.pos)
    if (!isCurrent()) return
    if (!targets) {
      if (kind === 'references' && origin.word) searchText(origin.word)
      else if (view) sayAt(view, origin.pos, t`This needs a language server for the file. None is running.`)
      return
    }
    const [only] = targets
    if (view && !only) {
      sayAt(view, origin.pos, nothingFound(kind))
      return
    }
    if (view && only && targets.length === 1 && kind !== 'references') {
      openTarget(only)
      return
    }
    source = { ...origin, kind }
    const files = await readPlaces(targets)
    if (!isCurrent()) return
    useSearch.getState().setPlaces({ kind, name: origin.word, files, collapsed: new Set() })
    useLayout.getState().showRightSidebar('search')
  } catch (error) {
    const reason = errorText(error)
    if (isCurrent()) toast.error(t`The language server did not answer: ${reason}`)
  }
}

export const listAgain = async () => {
  if (source) await list(null, source.kind, source)
}

const listCommand = (kind: PlacesKind) => (view: EditorView) => {
  const pos = view.state.selection.main.head
  const origin = originAt(view, pos)
  if (origin?.word) void list(view, kind, origin)
  else sayAt(view, pos, t`Put the cursor on a name first.`)
}

export const findReferences = listCommand('references')
export const findImplementations = listCommand('implementations')
export const findTypeDefinition = listCommand('typeDefinitions')

const viewCommand = (
  id: string,
  title: Command['title'],
  combo: string | null,
  action: (view: EditorView) => void
): Command => ({
  id,
  title,
  category: 'Editor',
  defaultKeys: combo === null ? null : keys(combo),
  when: 'editor',
  run: ({ target }) => {
    const view = viewOf(target)
    if (view) action(view)
  }
})

registerCommands([
  viewCommand('editor.findReferences', msg`Find all references`, 'Shift+F12', findReferences),
  viewCommand('editor.findImplementations', msg`Find implementations`, 'Meta+F12', findImplementations),
  viewCommand('editor.goToTypeDefinition', msg`Go to type definition`, null, findTypeDefinition)
])
