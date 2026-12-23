import { msg } from '@lingui/core/macro'
import { viewOf } from '@/features/editor/view'
import { NO_PROBLEMS } from '@/features/problems/list'
import { useProblems } from '@/features/problems/store'
import { useSearch } from '@/features/search/store'
import { registerCommands } from '@/features/shortcuts/store'
import type { Command, CommandRun } from '@/features/shortcuts/types'
import { keys } from '@/features/shortcuts/utils'
import { useWorkspace } from '@/features/workspace/store'
import { MORE_LINES } from './constants'
import { openChanges, openPlaces, openProblems, openSearch } from './sources'
import { openPlace, showMore } from './views'

const rootInFront = () => {
  const { projects, activeProjectKey } = useWorkspace.getState()
  return projects.find((project) => project.id === activeProjectKey)?.path ?? activeProjectKey
}

const openCommand = (id: string, title: Command['title'], run: () => void): Command => ({
  id: `excerpts.${id}`,
  title,
  category: 'Editor',
  defaultKeys: null,
  when: 'always',
  run
})

const withRoot = (action: (root: string) => void) => () => {
  const root = rootInFront()
  if (root !== null) action(root)
}

const atCursor =
  (action: (view: NonNullable<ReturnType<typeof viewOf>>, pos: number) => void) =>
  ({ target }: CommandRun) => {
    const view = viewOf(target)
    // The palette offers these in every editor.
    if (view?.dom.closest('[data-excerpts]')) action(view, view.state.selection.main.head)
  }

registerCommands([
  openCommand('search', msg`Open the search results in one editor`, () => {
    const { query, files, places } = useSearch.getState()
    if (places) openPlaces(places)
    else openSearch(query, files)
  }),
  openCommand(
    'problems',
    msg`Open the problems in one editor`,
    withRoot((root) => openProblems((useProblems.getState().byRoot[root] ?? NO_PROBLEMS).files))
  ),
  openCommand(
    'changes',
    msg`Open the uncommitted changes in one editor`,
    withRoot((root) => void openChanges(root))
  ),
  {
    id: 'excerpts.openFile',
    title: msg`Open the file at the cursor`,
    category: 'Editor',
    defaultKeys: keys('Alt+Enter'),
    when: 'excerpts',
    run: atCursor(openPlace)
  },
  {
    id: 'excerpts.showMore',
    title: msg`Show more lines around the cursor`,
    category: 'Editor',
    defaultKeys: keys('Alt+Shift+Enter'),
    when: 'excerpts',
    run: atCursor((view, pos) => showMore(view, pos, 'here', [MORE_LINES, MORE_LINES]))
  }
])
