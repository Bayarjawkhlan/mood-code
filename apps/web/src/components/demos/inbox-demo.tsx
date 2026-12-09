import { AgentLogo } from '@/components/agent-logo'
import type { AgentId } from '@/components/agent-logo'
import { StatusDot } from '@/components/app-window'
import { FileCodeIcon, TerminalIcon } from 'lucide-react'

type State = 'input' | 'working' | 'done'

export type InboxThread = {
  agent: AgentId
  project: string
  title: string
  state: State
  meta: string
  last: string
  tools: ReadonlyArray<string>
}

export const INBOX_THREADS: ReadonlyArray<InboxThread> = [
  {
    agent: 'codex',
    project: 'ledger-api',
    title: 'Fix half-cent rounding',
    state: 'input',
    meta: 'Needs approval',
    last: 'Run git push origin fix-rounding?',
    tools: ['Read src/money/to-cents.ts', 'Edit src/money/to-cents.ts', 'Bash pnpm test money']
  },
  {
    agent: 'claude',
    project: 'ledger-api',
    title: 'Rate limit the invoices API',
    state: 'working',
    meta: 'Working 1m 34s',
    last: 'Adding the middleware to the invoices router.',
    tools: ['Read src/routes/invoices.ts', 'Write src/middleware/rate-limit.ts', 'Edit src/routes/invoices.ts']
  },
  {
    agent: 'opencode',
    project: 'status-page',
    title: 'Plan the webhook retries',
    state: 'done',
    meta: 'Done 2m ago',
    last: 'The plan is in docs/retries.md: three tries with backoff.',
    tools: ['Read src/webhooks/send.ts', 'Write docs/retries.md']
  }
]

const GROUPS: ReadonlyArray<{ label: string; state: State; extra: ReadonlyArray<InboxThread> }> = [
  { label: 'Needs you', state: 'input', extra: [] },
  {
    label: 'Working',
    state: 'working',
    extra: [
      {
        agent: 'gemini',
        project: 'Weekly dependency check',
        title: 'Run of Monday 09:00',
        state: 'working',
        meta: 'Working 20s',
        last: 'Checking 42 packages for updates.',
        tools: []
      }
    ]
  },
  { label: 'Done, unread', state: 'done', extra: [] }
]

const TONE = { input: 'orange', working: 'lime', done: 'blue' } as const

const Row = ({ thread, active }: { thread: InboxThread; active: boolean }) => (
  <div className={`rounded-lg px-2.5 py-2 ${active ? 'bg-white/[0.07]' : ''}`}>
    <p className='flex items-center gap-1.5 text-[11px] text-muted-foreground'>
      <AgentLogo agent={thread.agent} />
      {thread.project}
      <span className={`ml-auto ${thread.state === 'input' ? 'text-orange' : ''}`}>{thread.meta}</span>
    </p>
    <p className='mt-1 flex items-center gap-1.5 truncate text-[13px] text-white'>
      <StatusDot tone={TONE[thread.state]} />
      {thread.title}
    </p>
    <p className='mt-0.5 truncate text-[11px] text-muted-foreground'>{thread.last}</p>
  </div>
)

export const ThreadView = ({ thread }: { thread: InboxThread }) => (
  <div className='flex h-full min-w-0 flex-1 flex-col'>
    <div className='flex h-10 shrink-0 items-center gap-2 border-b border-white/10 px-4'>
      <AgentLogo agent={thread.agent} />
      <span className='truncate text-white'>{thread.title}</span>
      <span className='ml-auto text-[11px] text-muted-foreground'>{thread.project}</span>
    </div>
    <div className='flex flex-1 flex-col gap-2 overflow-hidden p-4'>
      {thread.tools.map((tool) => (
        <div
          key={tool}
          className='flex items-center gap-2 rounded-lg border border-white/10 bg-white/[0.03] px-3 py-1.5 font-mono text-[12px] text-[#d4d4d4]'
        >
          {tool.startsWith('Bash') ? (
            <TerminalIcon className='size-3.5 text-muted-foreground' />
          ) : (
            <FileCodeIcon className='size-3.5 text-muted-foreground' />
          )}
          {tool}
        </div>
      ))}
      <p className='mt-1 text-[#d4d4d4]'>{thread.last}</p>
      {thread.state === 'input' ? (
        <div className='rounded-xl border border-orange/60 bg-orange/[0.08] p-3'>
          <p className='font-medium text-orange'>Run a command?</p>
          <p className='mt-2 rounded-md bg-black px-2 py-1.5 font-mono text-[12px]'>git push origin fix-rounding</p>
          <div className='mt-3 flex gap-2'>
            <span className='rounded-md bg-white px-2.5 py-1 font-medium text-black'>Allow</span>
            <span className='rounded-md border border-white/15 px-2.5 py-1'>Deny</span>
          </div>
        </div>
      ) : null}
      <div className='mt-auto rounded-xl border border-white/15 px-3 py-2.5 text-muted-foreground'>
        Ask anything. @ to mention a file, / for commands
      </div>
    </div>
  </div>
)

export const InboxDemo = () => {
  const needsYou = INBOX_THREADS[0]
  return (
    <div className='flex h-full'>
      <div className='flex w-full shrink-0 flex-col gap-3 overflow-hidden border-white/10 bg-black p-2 sm:w-72 sm:border-r'>
        {GROUPS.map((group) => (
          <div key={group.label}>
            <p className='mb-1 px-2.5 text-[11px] font-medium text-muted-foreground'>{group.label}</p>
            {[...INBOX_THREADS.filter((thread) => thread.state === group.state), ...group.extra].map((thread) => (
              <Row key={thread.title} thread={thread} active={thread === needsYou} />
            ))}
          </div>
        ))}
      </div>
      <div className='hidden min-w-0 flex-1 sm:flex'>{needsYou ? <ThreadView thread={needsYou} /> : null}</div>
    </div>
  )
}
