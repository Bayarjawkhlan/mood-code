import type { ReactNode } from 'react'
import { AgentLogo } from '@/components/agent-logo'
import type { AgentId } from '@/components/agent-logo'
import { Pointer, StatusDot } from '@/components/app-window'
import { CheckIcon, TerminalIcon } from 'lucide-react'

type SplitData = { agent: AgentId; model: string; title: string; lines: Array<string> }

const [CLAUDE, CODEX, GEMINI]: [SplitData, SplitData, SplitData] = [
  {
    agent: 'claude',
    model: 'Claude Code · Auto-accept edits',
    title: 'Rate limit the invoices API',
    lines: [
      'Read src/routes/invoices.ts',
      'Write src/middleware/rate-limit.ts',
      'Edit src/routes/invoices.ts',
      'Bash pnpm test invoices'
    ]
  },
  {
    agent: 'codex',
    model: 'Codex · Supervised',
    title: 'Fix half-cent rounding',
    lines: ['Read src/money/to-cents.ts', 'Edit src/money/to-cents.ts']
  },
  {
    agent: 'gemini',
    model: 'Gemini CLI · Auto',
    title: 'Document the payments endpoints',
    lines: ['Read src/routes/payments.ts', 'Read src/routes/refunds.ts', 'Write docs/payments.md']
  }
]

const Split = ({ split, children }: { split: SplitData; children?: ReactNode }) => (
  <div className='flex min-w-0 flex-col border-white/10 not-first:hidden md:not-first:flex md:not-last:border-r'>
    <div className='flex h-10 items-center gap-2 border-b border-white/10 px-3'>
      <AgentLogo agent={split.agent} />
      <span className='truncate text-white'>{split.title}</span>
    </div>
    <div className='flex flex-1 flex-col gap-2 p-3'>
      <p className='text-[11px] text-muted-foreground'>{split.model}</p>
      {split.lines.map((line) => (
        <div
          key={line}
          className='truncate rounded-md border border-white/10 bg-white/[0.03] px-2.5 py-1.5 font-mono text-[11px] text-[#d4d4d4]'
        >
          {line}
        </div>
      ))}
      {children}
    </div>
  </div>
)

export const ThreadsDemo = () => (
  <div className='grid h-full md:grid-cols-3'>
    <Split split={CODEX}>
      <div className='mt-1 grid'>
        <div className='demo-before rounded-xl border border-orange/60 bg-orange/[0.08] p-3'>
          <p className='flex items-center gap-2 text-[12px] font-medium text-orange'>
            <TerminalIcon className='size-3.5' />
            Run a command?
          </p>
          <p className='mt-2 rounded-md bg-black px-2 py-1.5 font-mono text-[11px] text-white'>pnpm test money</p>
          <div className='mt-3 flex flex-wrap gap-1.5 text-[12px]'>
            <span className='relative'>
              <span className='demo-target inline-flex rounded-md bg-white px-2.5 py-1 font-medium text-black'>
                Allow once
              </span>
              <Pointer from={{ x: 150, y: 110 }} />
            </span>
            <span className='rounded-md border border-white/15 px-2.5 py-1 text-white'>Allow for this thread</span>
            <span className='rounded-md border border-white/15 px-2.5 py-1 text-white'>Deny</span>
          </div>
        </div>
        <div className='flex flex-col gap-2 demo-after'>
          <div className='flex items-center gap-2 rounded-md border border-lime/40 bg-lime/10 px-2.5 py-1.5 font-mono text-[11px] text-lime'>
            <CheckIcon className='size-3.5' />
            pnpm test money · 24 passed
          </div>
          <p className='text-[#d4d4d4]'>
            Rounding now uses banker&apos;s rounding on the half cent. The two failing cases pass.
          </p>
          <p className='flex items-center gap-2 text-[11px] text-muted-foreground'>
            <StatusDot tone='lime' pulse />
            Working 52s
          </p>
        </div>
      </div>
    </Split>
    <Split split={CLAUDE}>
      <p className='text-[#d4d4d4]'>Added the middleware and applied it to every invoices route.</p>
      <p className='mt-auto flex items-center gap-2 text-[11px] text-muted-foreground'>
        <StatusDot tone='lime' pulse />
        Working 1m 34s
      </p>
    </Split>
    <Split split={GEMINI}>
      <p className='text-[#d4d4d4]'>Wrote eight endpoints with request and response examples.</p>
      <p className='mt-auto flex items-center gap-2 text-[11px] text-muted-foreground'>
        <StatusDot tone='grey' />
        Worked 40s
      </p>
    </Split>
  </div>
)
