import { useEffect, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { AppWindow } from '@/components/app-window'
import { EditorDemo } from '@/components/demos/editor-demo'
import { EnvironmentsDemo } from '@/components/demos/environments-demo'
import { GitDemo } from '@/components/demos/git-demo'
import { PhoneDemo } from '@/components/demos/phone-demo'
import { ThreadsDemo } from '@/components/demos/threads-demo'
import { UsageDemo } from '@/components/demos/usage-demo'

const TABS = [
  {
    id: 'threads',
    label: 'Threads in parallel',
    title: 'Three agents, side by side',
    body: 'Up to three splits, each with its own agent, model and access level. Approve a command from the card in the chat.',
    window: 'Mood Code',
    Demo: ThreadsDemo
  },
  {
    id: 'editor',
    label: 'Editor and terminal',
    title: 'Read the diff, run the tests',
    body: 'CodeMirror tabs with ⌘P, diff tabs and format on save. Below it, a terminal that suggests commands from your own history.',
    window: 'ledger-api',
    Demo: EditorDemo
  },
  {
    id: 'git',
    label: 'Git and pull requests',
    title: 'Commit, push and open the pull request',
    body: 'A generated commit message, Commit & push, and Create PR from the Git tab. Review, check and merge pull requests in place.',
    window: 'Git',
    Demo: GitDemo
  },
  {
    id: 'usage',
    label: 'Usage dashboard',
    title: 'Cost and tokens for every agent',
    body: 'Read from the CLIs’ own logs on this computer, from the past 24 hours to 90 days, by provider, model or day.',
    window: 'Usage',
    Demo: UsageDemo
  },
  {
    id: 'phone',
    label: 'Phone remote',
    title: 'Answer an approval from your phone',
    body: 'A paired phone lists your threads, sends prompts and answers approvals while the desktop window is hidden.',
    window: 'Phone remote',
    Demo: PhoneDemo
  },
  {
    id: 'environments',
    label: 'Environments',
    title: 'Work on another computer from this one',
    body: 'Pair a second computer running Mood Code, or reach it over SSH. Its threads, files and terminals open here.',
    window: 'Settings · Environments',
    Demo: EnvironmentsDemo
  }
] as const

const useInView = () => {
  const ref = useRef<HTMLDivElement>(null)
  const [inView, setInView] = useState(false)
  useEffect(() => {
    const node = ref.current
    if (!node) return
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) {
          setInView(true)
          observer.disconnect()
        }
      },
      { threshold: 0.4 }
    )
    observer.observe(node)
    return () => observer.disconnect()
  }, [])
  return { ref, inView }
}

export const FeatureTabs = () => {
  const [active, setActive] = useState<(typeof TABS)[number]['id']>('threads')
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([])
  const { ref, inView } = useInView()
  const index = TABS.findIndex((tab) => tab.id === active)
  const tab = TABS[index] ?? TABS[0]

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0
    if (step === 0) return
    event.preventDefault()
    const next = (index + step + TABS.length) % TABS.length
    const nextTab = TABS[next]
    if (!nextTab) return
    setActive(nextTab.id)
    tabRefs.current[next]?.focus()
  }

  return (
    <div>
      <div
        role='tablist'
        aria-label='Features'
        onKeyDown={onKeyDown}
        className='-mx-5 flex [scrollbar-width:none] gap-2 overflow-x-auto px-5 pb-2 sm:mx-0 sm:flex-wrap sm:px-0'
      >
        {TABS.map((item, itemIndex) => {
          const selected = item.id === active
          return (
            <button
              key={item.id}
              ref={(node) => {
                tabRefs.current[itemIndex] = node
              }}
              type='button'
              role='tab'
              id={`tab-${item.id}`}
              aria-selected={selected}
              aria-controls='feature-panel'
              tabIndex={selected ? 0 : -1}
              onClick={() => setActive(item.id)}
              className={`min-h-11 shrink-0 rounded-full border px-4 text-sm font-medium transition-[background-color,color,border-color] duration-150 ${
                selected
                  ? 'border-white bg-white text-black'
                  : 'border-white/15 text-muted-foreground hover:border-white/40 hover:text-white'
              }`}
            >
              {item.label}
            </button>
          )
        })}
      </div>
      <div
        id='feature-panel'
        role='tabpanel'
        aria-labelledby={`tab-${tab.id}`}
        className='mt-8 grid items-start gap-8 lg:grid-cols-[minmax(0,20rem)_minmax(0,1fr)] lg:gap-12'
      >
        <div key={`copy-${tab.id}`} className='enter lg:pt-6'>
          <h3 className='text-2xl font-semibold tracking-tight text-white sm:text-3xl'>{tab.title}</h3>
          <p className='mt-3 text-pretty text-muted-foreground'>{tab.body}</p>
        </div>
        <div ref={ref} className='relative'>
          <div
            aria-hidden='true'
            className='pointer-events-none absolute -inset-x-6 -top-10 -bottom-6 rounded-[3rem] bg-[radial-gradient(60%_60%_at_30%_20%,rgb(255_107_44/0.35),transparent),radial-gradient(50%_60%_at_85%_90%,rgb(59_130_255/0.35),transparent)] blur-2xl'
          />
          <div
            key={tab.id}
            className='demo-stage relative enter'
            data-play={inView ? '' : undefined}
            role='img'
            aria-label={`${tab.title}: ${tab.body}`}
          >
            <AppWindow title={tab.window}>
              <div className='h-[380px] overflow-hidden sm:h-[420px]'>
                <tab.Demo />
              </div>
            </AppWindow>
          </div>
        </div>
      </div>
    </div>
  )
}
