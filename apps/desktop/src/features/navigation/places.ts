import { msg } from '@lingui/core/macro'
import { onCursor, onDocChange, onFilesMoved, revealInFile } from '@/features/editor/buffers'
import { groupOf, useEditor } from '@/features/editor/store'
import { movedPath } from '@/features/files/paths'
import { registerCommands } from '@/features/shortcuts/store'
import { keys } from '@/features/shortcuts/utils'
import { NO_PLACES, edited, isNear, stepped, visited, withPaths } from './history'
import type { Place } from './history'

const ARRIVAL_MS = 3_000

let history = NO_PLACES

// On the way to a place the editor may first show the file where it was left, which is no place of its own.
let heading: Place | null = null
let headingTimer: ReturnType<typeof setTimeout> | undefined

const setHeading = (place: Place | null) => {
  clearTimeout(headingTimer)
  heading = place
  if (place) headingTimer = setTimeout(() => setHeading(null), ARRIVAL_MS)
}

const fileInFront = () => {
  const group = groupOf(useEditor.getState().focusedGroupId)
  const tab = group?.tabs.find((item) => item.id === group.activeId)
  return tab?.kind === 'file' ? tab.path : null
}

const go = (step: 1 | -1) => {
  const next = stepped(history, step, fileInFront())
  const place = next?.places[next.at]
  if (!next || !place) return
  history = next
  setHeading(place)
  revealInFile(place.path, { line: place.line, column: place.column, length: 0 }, { isPreview: true })
}

onCursor((place) => {
  if (heading) {
    if (!isNear(heading, place)) return
    setHeading(null)
  }
  history = visited(history, place)
})

onDocChange((path, changes, after, before) => {
  history = edited(history, path, before, after, changes)
})

onFilesMoved((moves) => {
  history = withPaths(history, (path) => movedPath(path, moves))
})

registerCommands([
  {
    id: 'editor.goBack',
    title: msg`Go back to the last place in the code`,
    category: 'Editor',
    defaultKeys: keys('Ctrl+Minus'),
    when: 'editor',
    run: () => go(-1)
  },
  {
    id: 'editor.goForward',
    title: msg`Go forward to the next place in the code`,
    category: 'Editor',
    defaultKeys: keys('Ctrl+Shift+Minus'),
    when: 'editor',
    run: () => go(1)
  }
])
