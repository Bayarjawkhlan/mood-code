import { AGENTS, AgentLogo } from '@/components/agent-logo'
import { ArrowUpIcon, CheckIcon, ChevronDownIcon, PaperclipIcon, StarIcon } from 'lucide-react'

const MODELS = ['Default', 'Opus', 'Sonnet', 'Haiku']

export const PickerDemo = () => (
  <div className='flex h-full flex-col justify-end gap-3 overflow-hidden p-3'>
    <div className='flex rounded-xl border border-white/15 bg-raised shadow-[0_20px_60px_-20px_rgb(0_0_0/0.9)]'>
      <div className='flex flex-col gap-0.5 border-r border-white/10 p-1.5'>
        <span className='flex size-7 items-center justify-center rounded-md text-muted-foreground'>
          <StarIcon className='size-4' />
        </span>
        {AGENTS.map((agent) => (
          <span
            key={agent.id}
            className={`flex size-7 items-center justify-center rounded-md ${agent.id === 'claude' ? 'bg-white/10' : ''}`}
          >
            <AgentLogo agent={agent.id} className='size-4' />
          </span>
        ))}
      </div>
      <div className='min-w-0 flex-1 p-1.5'>
        <p className='flex h-7 items-center px-3 text-[12px] font-medium text-muted-foreground'>Claude Code</p>
        {MODELS.map((model) => (
          <div
            key={model}
            className={`flex h-8 items-center gap-3 rounded-lg px-3 ${model === 'Opus' ? 'bg-white/[0.07] text-white' : 'text-white/80'}`}
          >
            {model}
            {model === 'Opus' ? <CheckIcon className='ml-auto size-4 shrink-0 text-white' /> : null}
          </div>
        ))}
      </div>
    </div>
    <div className='flex items-center gap-2 rounded-xl border border-white/15 bg-white/[0.03] p-2.5 text-[11px] text-muted-foreground max-sm:hidden'>
      <PaperclipIcon className='size-3.5' />
      <span className='flex items-center gap-1 rounded-full bg-lime/15 px-2 py-0.5 text-lime'>
        Supervised
        <ChevronDownIcon className='size-3' />
      </span>
      <span className='ml-auto flex items-center gap-1 rounded-full bg-white/10 px-2 py-0.5 text-white'>
        <AgentLogo agent='claude' className='size-3' />
        Opus
        <ChevronDownIcon className='size-3' />
      </span>
      <span className='flex size-6 items-center justify-center rounded-full bg-orange text-black'>
        <ArrowUpIcon className='size-3.5' />
      </span>
    </div>
  </div>
)
