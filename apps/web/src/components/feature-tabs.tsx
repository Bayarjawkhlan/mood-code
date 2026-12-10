import { useEffect, useRef, useState } from 'react'
import type { KeyboardEvent, ReactNode } from 'react'
import { Screenshot } from '@/components/screenshot'
import { SHOTS } from '@/lib/shots'
import type { ShotId } from '@/lib/shots'

const TABS: ReadonlyArray<{
  id: string
  label: string
  title: string
  body: string
  shot: ShotId
}> = [
  {
    id: 'threads',
    label: 'Threads in parallel',
    title: 'Agents side by side',
    body: 'Open as many splits as fit, each with its own agent, model and access level. Approve a command from the card in the chat.',
    shot: 'tab-threads'
  },
  {
    id: 'editor',
    label: 'Editor and terminal',
    title: 'Read the diff, run the tests',
    body: 'CodeMirror tabs with ⌘P, diff tabs and format on save. Below it, a terminal that suggests commands from your own history.',
    shot: 'tab-editor'
  },
  {
    id: 'git',
    label: 'Git and pull requests',
    title: 'Commit, push and open the pull request',
    body: 'A generated commit message, Commit & push, and Create PR from the Git tab. Review, check and merge pull requests in place.',
    shot: 'tab-git'
  },
  {
    id: 'usage',
    label: 'Usage dashboard',
    title: 'Cost and tokens for every agent',
    body: 'Read from the CLIs’ own logs on this computer, from the past 24 hours to 90 days, by provider, model or day.',
    shot: 'tab-usage'
  },
  {
    id: 'phone',
    label: 'Phone remote',
    title: 'Answer an approval from your phone',
    body: 'A paired phone lists your threads, sends prompts and answers approvals while the desktop window is hidden.',
    shot: 'tab-phone'
  },
  {
    id: 'environments',
    label: 'Environments',
    title: 'Work on another computer from this one',
    body: 'Pair a second computer running Mood Code, or reach it over SSH. Its threads, files and terminals open here.',
    shot: 'tab-environments'
  },
  {
    id: 'inbox',
    label: 'Inbox',
    title: 'Every thread that needs you, in one list',
    body: 'Needs you, Working and Done, unread, across every project and environment. Approve a command from its row, or mark a thread unread for later.',
    shot: 'tab-inbox'
  },
  {
    id: 'schedules',
    label: 'Schedules',
    title: 'Agents that run on a timetable',
    body: 'Give an agent instructions, a folder and a repeat. Each run lands in the schedule’s History, and the Inbox lists it only when it needs you.',
    shot: 'tab-schedules'
  }
]

const STEP: Partial<Record<string, number>> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }

export const FeatureTabs = ({ heading }: { heading: ReactNode }) => {
  const [active, setActive] = useState(0)
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([])
  const panelRefs = useRef<Array<HTMLDivElement | null>>([])

  // Hidden panels stay findable with the browser's find in page; a match there selects its tab.
  useEffect(() => {
    const cleanups = panelRefs.current.map((panel, index) => {
      if (!panel) return () => {}
      if (index !== active) panel.hidden = 'until-found'
      const onMatch = () => setActive(index)
      panel.addEventListener('beforematch', onMatch)
      return () => panel.removeEventListener('beforematch', onMatch)
    })
    return () => cleanups.forEach((cleanup) => cleanup())
  }, [active])

  const select = (index: number, focus: boolean) => {
    setActive(index)
    const tab = tabRefs.current[index]
    if (!tab) return
    if (focus) tab.focus()
    const options: ScrollIntoViewOptions & { container?: 'nearest' } = {
      block: 'nearest',
      inline: 'nearest',
      container: 'nearest'
    }
    tab.scrollIntoView(options)
  }

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const last = TABS.length - 1
    const step = STEP[event.key]
    const next =
      event.key === 'Home' ? 0 : event.key === 'End' ? last : step ? (active + step + TABS.length) % TABS.length : null
    if (next === null) return
    event.preventDefault()
    select(next, true)
  }

  return (
    <div className='grid gap-8 lg:grid-cols-12 lg:gap-x-6'>
      <div className='min-w-0 lg:col-span-5'>
        {heading}
        <div
          role='tablist'
          aria-label='Features'
          onKeyDown={onKeyDown}
          className='tab-scroller -mx-5 mt-8 flex gap-2 px-5 sm:-mx-8 sm:px-8 lg:mx-0 lg:mt-10 lg:flex-col lg:gap-1 lg:px-0'
        >
          {TABS.map((tab, index) => (
            <button
              key={tab.id}
              ref={(node) => {
                tabRefs.current[index] = node
              }}
              type='button'
              role='tab'
              id={`tab-${tab.id}`}
              aria-selected={index === active}
              tabIndex={index === active ? 0 : -1}
              onClick={() => select(index, false)}
              className='feature-tab'
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>
      <div className='grid min-w-0 lg:col-span-7'>
        {TABS.map((tab, index) => {
          const selected = index === active
          return (
            <div
              key={tab.id}
              ref={(node) => {
                panelRefs.current[index] = node
              }}
              role='tabpanel'
              aria-labelledby={`tab-${tab.id}`}
              hidden={!selected}
              className='[grid-area:1/1]'
            >
              <div className={selected ? 'panel-enter' : undefined}>
                <h3 className='text-xl font-semibold tracking-tight text-white'>{tab.title}</h3>
                <p className='mt-3 max-w-2xl text-pretty text-muted-foreground'>{tab.body}</p>
                <div className='shot-ground mt-6 flex justify-center rounded-3xl'>
                  <Screenshot id={tab.shot} className={SHOTS[tab.shot].device === 'phone' ? 'py-6' : 'w-full'} />
                </div>
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
