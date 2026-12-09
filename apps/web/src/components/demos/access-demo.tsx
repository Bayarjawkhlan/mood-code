import { AgentLogo } from '@/components/agent-logo'
import { ArrowUpIcon, CheckIcon, ChevronDownIcon, PaperclipIcon } from 'lucide-react'

const LEVELS = [
  { name: 'Supervised', body: 'Asks before commands and file changes', color: 'bg-lime' },
  { name: 'Auto-accept edits', body: 'Approves edits, asks before other actions', color: 'bg-[#e2f53d]' },
  { name: 'Auto', body: 'Supported agents approve routine actions; others still ask', color: 'bg-orange' },
  { name: 'Full access', body: 'Allows commands and edits without prompts', color: 'bg-red' }
]

export const AccessDemo = () => (
  <div className='flex h-full flex-col justify-end gap-3 overflow-hidden p-4'>
    <div className='rounded-xl border border-white/15 bg-raised p-1.5 shadow-[0_20px_60px_-20px_rgb(0_0_0/0.9)]'>
      {LEVELS.map((level, index) => (
        <div
          key={level.name}
          className={`flex items-center gap-3 rounded-lg px-3 py-2 ${index === 1 ? 'bg-white/[0.07]' : ''}`}
        >
          <span className={`size-2.5 shrink-0 rounded-full ${level.color}`} />
          <div className='min-w-0'>
            <p className='text-white'>{level.name}</p>
            <p className='truncate text-[12px] text-muted-foreground'>{level.body}</p>
          </div>
          {index === 1 ? <CheckIcon className='ml-auto size-4 shrink-0 text-white' /> : null}
        </div>
      ))}
    </div>
    <div className='rounded-xl border border-white/15 bg-white/[0.03] p-3'>
      <p className='text-muted-foreground'>Ask anything. @ to mention a file, / for commands</p>
      <div className='mt-3 flex items-center gap-2 text-[11px] text-muted-foreground'>
        <PaperclipIcon className='size-3.5' />
        <span className='flex items-center gap-1 rounded-full bg-[#e2f53d]/15 px-2 py-0.5 text-[#e2f53d]'>
          Auto-accept edits
          <ChevronDownIcon className='size-3' />
        </span>
        <span className='ml-auto flex items-center gap-1'>
          <AgentLogo agent='claude' className='size-3' />
          Opus
        </span>
        <span className='flex size-6 items-center justify-center rounded-full bg-orange text-black'>
          <ArrowUpIcon className='size-3.5' />
        </span>
      </div>
    </div>
  </div>
)
