import { AgentLogo } from '@/components/agent-logo'
import type { AgentId } from '@/components/agent-logo'
import { StatusDot } from '@/components/app-window'
import { CheckIcon, PlusIcon } from 'lucide-react'

const SCHEDULES: ReadonlyArray<{ agent: AgentId; name: string; repeat: string; next: string; paused?: boolean }> = [
  { agent: 'claude', name: 'Weekly dependency check', repeat: 'Mondays 09:00', next: 'Next Mon 09:00' },
  { agent: 'codex', name: 'Nightly test run', repeat: 'Every day 02:00', next: 'Next 02:00' },
  { agent: 'gemini', name: 'Monday changelog', repeat: 'Mondays 17:00', next: 'Paused', paused: true }
]

const RUNS = [
  { date: 'Mon 8 Dec, 09:00', status: 'Done', time: '3m 12s', tone: 'text-lime' },
  { date: 'Mon 1 Dec, 09:00', status: 'Done', time: '2m 48s', tone: 'text-lime' },
  { date: 'Mon 24 Nov, 09:04', status: 'Ran late', time: '3m 30s', tone: 'text-orange' }
]

export const SchedulesDemo = () => (
  <div className='flex h-full'>
    <div className='hidden w-56 shrink-0 flex-col gap-2 border-r border-white/10 bg-black p-2 md:flex'>
      <p className='flex items-center justify-between px-1.5 py-1 font-medium text-white'>
        Schedules
        <PlusIcon className='size-4 text-muted-foreground' />
      </p>
      {SCHEDULES.map((schedule, index) => (
        <div
          key={schedule.name}
          className={`rounded-lg border px-2.5 py-2 ${index === 0 ? 'border-white/20 bg-white/[0.07]' : 'border-white/10'}`}
        >
          <p className='flex items-center gap-1.5 truncate text-[13px] text-white'>
            <AgentLogo agent={schedule.agent} />
            {schedule.name}
          </p>
          <p className='mt-1 text-[11px] text-muted-foreground'>{schedule.repeat}</p>
          <p className={`text-[11px] ${schedule.paused ? 'text-orange' : 'text-muted-foreground'}`}>{schedule.next}</p>
        </div>
      ))}
    </div>
    <div className='flex min-w-0 flex-1 flex-col border-white/10 lg:border-r'>
      <div className='flex h-10 shrink-0 items-center gap-4 border-b border-white/10 px-4'>
        <span className='truncate text-white'>Weekly dependency check</span>
        <span className='ml-auto text-muted-foreground'>Detail</span>
        <span className='rounded-md bg-white/10 px-2 py-0.5 text-white'>History</span>
      </div>
      <div className='flex flex-col gap-1 p-3'>
        {RUNS.map((run, index) => (
          <div
            key={run.date}
            className={`flex items-center gap-3 rounded-lg px-3 py-2.5 ${index === 0 ? 'bg-white/[0.07]' : ''}`}
          >
            <StatusDot tone={run.status === 'Done' ? 'lime' : 'orange'} />
            <span className='text-white'>{run.date}</span>
            <span className={`ml-auto text-[12px] ${run.tone}`}>{run.status}</span>
            <span className='w-14 text-right font-mono text-[11px] text-muted-foreground'>{run.time}</span>
          </div>
        ))}
      </div>
    </div>
    <div className='hidden w-80 shrink-0 flex-col lg:flex'>
      <div className='flex h-10 shrink-0 items-center border-b border-white/10 px-4 text-white'>Mon 8 Dec, 09:00</div>
      <div className='flex flex-col gap-2 p-4'>
        {['Bash pnpm outdated', 'Edit package.json', 'Bash pnpm test'].map((tool) => (
          <div
            key={tool}
            className='rounded-md border border-white/10 bg-white/[0.03] px-2.5 py-1.5 font-mono text-[11px] text-[#d4d4d4]'
          >
            {tool}
          </div>
        ))}
        <p className='mt-1 text-[#d4d4d4]'>Three minor updates applied. All 214 tests pass.</p>
        <p className='flex items-center gap-1.5 text-[12px] text-lime'>
          <CheckIcon className='size-3.5' />
          Done in 3m 12s
        </p>
      </div>
    </div>
  </div>
)
