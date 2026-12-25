import { msg } from '@lingui/core/macro'
import { viewOf } from '@/features/editor/view'
import { registerCommands } from '@/features/shortcuts/store'
import { keys } from '@/features/shortcuts/utils'
import { askForSuggestion } from './extension'

registerCommands([
  {
    id: 'editor.askForSuggestion',
    title: msg`Ask for a suggestion`,
    category: 'Editor',
    defaultKeys: keys('Alt+Backslash'),
    when: 'editor',
    unless: 'field',
    run: ({ target }) => {
      const view = viewOf(target)
      if (!view) return
      view.focus()
      askForSuggestion(view)
    }
  }
])
