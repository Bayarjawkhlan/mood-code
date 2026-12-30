import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'

// What an IDE window asks the main window to open; `PAGES` has no entry for it, because it is no tab.
export const TOUR_PAGE = 'tour'

type Stop = {
  id: string
  // Null has nothing to point at. A stop whose part is not on screen is left out of the tour.
  target: string | null
  title: MessageDescriptor
  text: MessageDescriptor
  command?: string
}

export const TOUR_STOPS = [
  {
    id: 'projects',
    target: '[data-tour="projects"]',
    title: msg`Projects and threads`,
    text: msg`A project is a folder with your code. Its threads are listed under it, one for each piece of work you give an agent.`
  },
  {
    id: 'newThread',
    target: '[data-tour="new-thread"]',
    title: msg`New thread`,
    text: msg`Start here. Pick a project and an agent, and write what you want done.`,
    command: 'thread.new'
  },
  {
    id: 'panels',
    target: '[data-tour="panels"]',
    title: msg`Editor and terminal`,
    text: msg`These buttons show the terminal, and the sidebar with your files, search and Git. A file you open there gets an editor beside the thread.`
  },
  {
    id: 'inbox',
    target: '[data-nav-id="inbox"]',
    title: msg`Inbox`,
    text: msg`When an agent has a question, needs your approval or is done, its thread shows up here.`,
    command: 'view.inbox'
  },
  {
    id: 'pomodoro',
    target: '[data-tour="pomodoro"]',
    title: msg`Pomodoro`,
    text: msg`Start a focus and the timer counts down. Then a blurred layer covers the app while you take a break. You set the times in Settings.`
  },
  {
    id: 'music',
    target: '[data-tour="music"]',
    title: msg`Music player`,
    text: msg`Choose a folder with your music and it plays here while you work. Nothing starts by itself. Right-click the player to hide it.`
  },
  {
    id: 'commands',
    target: null,
    title: msg`Every command in one place`,
    text: msg`The command palette finds everything Mood Code can do by its name. You can open this tour from there again.`,
    command: 'general.commandPalette'
  }
] as const satisfies ReadonlyArray<Stop>
