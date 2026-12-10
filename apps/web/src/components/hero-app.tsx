import { AgentLogo } from '@/components/agent-logo'
import type { AgentId } from '@/components/agent-logo'
import { AppWindow, StatusDot } from '@/components/app-window'
import {
  ArrowUpIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  FileCodeIcon,
  GitBranchIcon,
  PaperclipIcon,
  SearchIcon,
  SquarePenIcon,
  TerminalIcon
} from 'lucide-react'

const THREADS: ReadonlyArray<{ agent: AgentId; title: string; meta: string; state: 'working' | 'done' | 'input' }> = [
  { agent: 'claude', title: 'Rate limit the invoices API', meta: 'Working 1m 34s', state: 'working' },
  { agent: 'codex', title: 'Fix half-cent rounding in toCents', meta: 'Needs input', state: 'input' },
  { agent: 'gemini', title: 'Document the payments endpoints', meta: 'Worked 40s', state: 'done' },
  { agent: 'opencode', title: 'Plan the webhook retries', meta: 'Worked 2m 3s', state: 'done' }
]

const TOOLS = [
  { verb: 'Read', target: 'src/routes/invoices.ts' },
  { verb: 'Write', target: 'src/middleware/rate-limit.ts' },
  { verb: 'Edit', target: 'src/routes/invoices.ts' },
  { verb: 'Bash', target: 'pnpm test' }
]

const ThreadList = () => (
  <div className='hidden w-60 shrink-0 flex-col border-r border-white/10 bg-black p-2 lg:flex'>
    <div className='mb-2 flex items-center gap-2'>
      <div className='flex h-8 flex-1 items-center gap-2 rounded-md bg-white/5 px-2 text-muted-foreground'>
        <SearchIcon className='size-3.5' />
        Search
      </div>
      <SquarePenIcon className='size-4 text-muted-foreground' />
    </div>
    {THREADS.map((thread, index) => (
      <div
        key={thread.title}
        className={`rounded-lg px-2.5 py-2 ${index === 0 ? 'bg-white/[0.07] shadow-[inset_2px_0_0_var(--orange)]' : ''}`}
      >
        <div className='flex items-center justify-between gap-2 text-[11px] text-muted-foreground'>
          <span className='flex items-center gap-1.5'>
            <span className='rounded bg-blue px-1 font-mono text-[9px] font-bold text-black'>LA</span>
            ledger-api
          </span>
          <AgentLogo agent={thread.agent} />
        </div>
        <p className='mt-1 truncate text-[13px] text-white'>{thread.title}</p>
        <p className='mt-0.5 flex items-center gap-1.5 text-[11px] text-muted-foreground'>
          <StatusDot
            tone={thread.state === 'working' ? 'lime' : thread.state === 'input' ? 'orange' : 'grey'}
            pulse={thread.state === 'working'}
          />
          <span className={thread.state === 'input' ? 'text-orange' : undefined}>{thread.meta}</span>
        </p>
      </div>
    ))}
  </div>
)

const Chat = () => (
  <div className='flex min-w-0 flex-1 flex-col'>
    <div className='flex h-10 items-center gap-2 border-b border-white/10 px-4 text-muted-foreground'>
      <AgentLogo agent='claude' />
      <span className='truncate text-white'>Rate limit the invoices API</span>
      <span className='ml-auto hidden items-center gap-1 rounded-full border border-white/10 px-2 py-0.5 text-[11px] sm:flex'>
        <GitBranchIcon className='size-3' />
        rate-limit-invoices
      </span>
    </div>
    <div className='flex flex-1 flex-col gap-3 overflow-hidden px-4 py-4 sm:px-6'>
      <p className='ml-auto max-w-md rounded-xl bg-white/[0.08] px-3.5 py-2.5 text-white'>
        Add a per-key rate limit to the invoices routes, 60 requests a minute. Return 429 with a JSON error.
      </p>
      <p className='text-[#d4d4d4]'>
        I&apos;ll read the invoices router, then add a small middleware so the limit can be reused.
      </p>
      <div className='flex flex-col gap-1.5'>
        {TOOLS.map((tool) => (
          <div
            key={tool.verb + tool.target}
            className='flex items-center gap-2 rounded-lg border border-white/10 bg-white/[0.03] px-3 py-1.5'
          >
            <ChevronRightIcon className='size-3 text-muted-foreground' />
            {tool.verb === 'Bash' ? (
              <TerminalIcon className='size-3.5 text-muted-foreground' />
            ) : (
              <FileCodeIcon className='size-3.5 text-muted-foreground' />
            )}
            <span className='text-white'>{tool.verb}</span>
            <span className='truncate font-mono text-[12px] text-blue'>{tool.target}</span>
            {tool.verb === 'Bash' ? <span className='ml-auto font-mono text-[11px] text-lime'>38 passed</span> : null}
          </div>
        ))}
      </div>
      <p className='text-[#d4d4d4]'>
        Done. <code className='font-mono text-[12px] text-blue'>rate-limit.ts</code> keeps a one-minute window per{' '}
        <code className='font-mono text-[12px] text-white'>x-api-key</code> and answers 429 past the limit.
      </p>
      <div className='mt-auto rounded-xl border border-white/15 bg-white/[0.03] p-3'>
        <p className='text-muted-foreground'>Ask anything. @ to mention a file, / for commands</p>
        <div className='mt-3 flex items-center gap-2 text-[11px] text-muted-foreground'>
          <PaperclipIcon className='size-3.5' />
          <span className='flex items-center gap-1 rounded-full bg-lime/15 px-2 py-0.5 text-lime'>
            Auto-accept edits
            <ChevronDownIcon className='size-3' />
          </span>
          <span className='ml-auto hidden items-center gap-1 sm:flex'>
            <AgentLogo agent='claude' className='size-3' />
            Opus
          </span>
          <span className='flex size-6 items-center justify-center rounded-full bg-orange text-black'>
            <ArrowUpIcon className='size-3.5' />
          </span>
        </div>
      </div>
    </div>
  </div>
)

const GitPanel = () => (
  <div className='hidden w-64 shrink-0 flex-col gap-3 border-l border-white/10 bg-black p-3 md:flex'>
    <div className='flex gap-1 text-[12px]'>
      {['Files', 'Search', 'Git', 'Scripts'].map((tab) => (
        <span
          key={tab}
          className={`rounded-md px-2 py-1 ${tab === 'Git' ? 'bg-white/10 text-white' : 'text-muted-foreground'}`}
        >
          {tab}
        </span>
      ))}
    </div>
    <div className='rounded-lg border border-white/10'>
      <div className='flex items-center gap-2 border-b border-white/10 px-3 py-2'>
        <GitBranchIcon className='size-3.5 text-orange' />
        rate-limit-invoices
      </div>
      <div className='flex items-center justify-between px-3 py-2 text-muted-foreground'>
        Uncommitted changes
        <span className='font-mono text-[11px]'>
          <span className='text-lime'>+16</span> <span className='text-red'>−2</span>
        </span>
      </div>
    </div>
    <div className='rounded-lg border border-white/10 p-2.5 text-[12px] text-[#d4d4d4]'>
      Add per-key rate limit to invoices routes
    </div>
    <div className='flex h-8 items-center justify-center rounded-md bg-white font-medium text-black'>Commit & push</div>
    <p className='mt-1 text-[11px] font-medium text-muted-foreground'>Changes 2</p>
    {[
      { name: 'invoices.ts', dir: 'src/routes', mark: 'M', tone: 'text-orange' },
      { name: 'rate-limit.ts', dir: 'src/middleware', mark: 'U', tone: 'text-lime' }
    ].map((file) => (
      <div key={file.name} className='flex items-center gap-2 text-[12px]'>
        <span className='rounded-sm bg-blue px-0.5 font-mono text-[8px] font-bold text-black'>TS</span>
        <span className='text-white'>{file.name}</span>
        <span className='truncate text-muted-foreground'>{file.dir}</span>
        <span className={`ml-auto font-mono ${file.tone}`}>{file.mark}</span>
      </div>
    ))}
  </div>
)

export const HeroApp = () => (
  <AppWindow title='Mood Code'>
    <div className='flex h-[460px] sm:h-[500px] lg:h-full'>
      <ThreadList />
      <Chat />
      <GitPanel />
    </div>
  </AppWindow>
)
