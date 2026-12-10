import { AgentLogo } from '@/components/agent-logo'
import type { AgentId } from '@/components/agent-logo'
import { PhoneStatusBar } from '@/components/phone-frame'
import { ChevronLeftIcon, ClockIcon, GitPullRequestIcon, InboxIcon, ListIcon, TerminalIcon } from 'lucide-react'

const TABS = [
  { label: 'Threads', icon: ListIcon },
  { label: 'Inbox', icon: InboxIcon },
  { label: 'Schedules', icon: ClockIcon },
  { label: 'Pulls', icon: GitPullRequestIcon }
] as const

const TabBar = ({ active }: { active: (typeof TABS)[number]['label'] }) => (
  <div className='mt-auto grid grid-cols-4 border-t border-white/10 px-2 pt-2 pb-5 text-[9px]'>
    {TABS.map(({ label, icon: Icon }) => (
      <span
        key={label}
        className={`relative flex flex-col items-center gap-1 ${label === active ? 'text-orange' : 'text-muted-foreground'}`}
      >
        <Icon className='size-4' />
        {label}
        {label === 'Inbox' ? (
          <span className='absolute -top-1 left-1/2 ml-1.5 rounded-full bg-red px-1 text-[8px] font-bold text-black'>
            2
          </span>
        ) : null}
      </span>
    ))}
  </div>
)

type Row = { agent: AgentId; title: string; meta: string; tone: string }

const THREADS: ReadonlyArray<Row> = [
  { agent: 'claude', title: 'Rate limit the invoices API', meta: 'Working', tone: 'text-lime' },
  { agent: 'codex', title: 'Fix half-cent rounding', meta: 'Needs input', tone: 'text-orange' },
  { agent: 'gemini', title: 'Document the payments endpoints', meta: 'Done', tone: 'text-muted-foreground' },
  { agent: 'opencode', title: 'Plan the webhook retries', meta: 'Done', tone: 'text-muted-foreground' }
]

export const PhoneThreadsScreen = () => (
  <>
    <PhoneStatusBar />
    <div className='px-4 pt-2 pb-3'>
      <p className='text-2xl font-semibold tracking-tight'>Threads</p>
      <p className='text-[11px] text-muted-foreground'>MacBook Pro · connected</p>
    </div>
    <div className='flex flex-col gap-2 px-3'>
      {THREADS.map((thread) => (
        <div key={thread.title} className='rounded-2xl bg-white/[0.06] p-3'>
          <p className='flex items-center gap-2 text-[11px] text-muted-foreground'>
            <AgentLogo agent={thread.agent} />
            ledger-api
            <span className={`ml-auto ${thread.tone}`}>{thread.meta}</span>
          </p>
          <p className='mt-1 truncate text-[13px] font-medium'>{thread.title}</p>
        </div>
      ))}
    </div>
    <TabBar active='Threads' />
  </>
)

export const PhoneApprovalScreen = () => (
  <>
    <PhoneStatusBar />
    <div className='flex items-center gap-2 border-b border-white/10 px-3 pb-2.5'>
      <ChevronLeftIcon className='size-4 text-blue' />
      <AgentLogo agent='codex' />
      <span className='truncate font-medium'>Fix half-cent rounding</span>
    </div>
    <div className='flex flex-1 flex-col gap-2.5 p-3'>
      <p className='ml-auto max-w-[85%] rounded-2xl bg-blue px-3 py-2 text-white'>
        Run the money tests, then push the branch.
      </p>
      <p className='text-[#d4d4d4]'>All 24 money tests pass. Pushing the branch now.</p>
      <div className='rounded-2xl border border-orange/60 bg-orange/[0.08] p-3'>
        <p className='flex items-center gap-1.5 font-medium text-orange'>
          <TerminalIcon className='size-3.5' />
          Run a command?
        </p>
        <p className='mt-2 rounded-lg bg-black px-2 py-1.5 font-mono text-[11px]'>git push origin fix-rounding</p>
        <div className='mt-3 grid grid-cols-2 gap-2'>
          <span className='flex h-9 items-center justify-center rounded-xl bg-white font-medium text-black'>Allow</span>
          <span className='flex h-9 items-center justify-center rounded-xl border border-white/15'>Deny</span>
        </div>
      </div>
      <div className='mt-auto mb-4 rounded-2xl border border-white/15 px-3 py-2.5 text-muted-foreground'>
        Message Codex
      </div>
    </div>
  </>
)

const INBOX: ReadonlyArray<{ group: string; rows: ReadonlyArray<Row> }> = [
  {
    group: 'Needs you',
    rows: [{ agent: 'codex', title: 'Fix half-cent rounding', meta: 'Run git push?', tone: 'text-orange' }]
  },
  {
    group: 'Working',
    rows: [
      { agent: 'claude', title: 'Rate limit the invoices API', meta: 'Working 1m 34s', tone: 'text-lime' },
      { agent: 'gemini', title: 'Weekly dependency check', meta: 'Working 20s', tone: 'text-lime' }
    ]
  },
  {
    group: 'Unread',
    rows: [{ agent: 'opencode', title: 'Plan the webhook retries', meta: 'Done 2m ago', tone: 'text-blue' }]
  }
]

export const PhoneInboxScreen = () => (
  <>
    <PhoneStatusBar />
    <div className='px-4 pt-2 pb-2'>
      <p className='text-2xl font-semibold tracking-tight'>Inbox</p>
    </div>
    <div className='flex flex-col gap-3 px-3'>
      {INBOX.map((section) => (
        <div key={section.group}>
          <p className='mb-1.5 px-1 text-[10px] font-semibold text-muted-foreground'>{section.group}</p>
          <div className='flex flex-col gap-1.5'>
            {section.rows.map((row) => (
              <div key={row.title} className='rounded-2xl bg-white/[0.06] px-3 py-2.5'>
                <p className='flex items-center gap-2 text-[13px] font-medium'>
                  <AgentLogo agent={row.agent} />
                  <span className='truncate'>{row.title}</span>
                </p>
                <p className={`mt-0.5 text-[11px] ${row.tone}`}>{row.meta}</p>
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
    <TabBar active='Inbox' />
  </>
)
