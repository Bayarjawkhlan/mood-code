import { AgentLogo } from '@/components/agent-logo'
import type { AgentId } from '@/components/agent-logo'
import { Pointer, StatusDot } from '@/components/app-window'
import { MonitorIcon, PlusIcon, ServerIcon } from 'lucide-react'

const ENVIRONMENTS: ReadonlyArray<{
  name: string
  via: string
  state: 'Connected' | 'Offline'
  agents: Array<AgentId>
  icon: typeof ServerIcon
}> = [
  { name: 'studio-mac', via: 'LAN', state: 'Connected', agents: ['claude', 'codex'], icon: MonitorIcon },
  { name: 'build-box', via: 'SSH', state: 'Connected', agents: ['claude', 'opencode'], icon: ServerIcon },
  { name: 'old-macbook', via: 'Tailscale', state: 'Offline', agents: ['codex'], icon: MonitorIcon }
]

export const EnvironmentsDemo = () => (
  <div className='flex h-full flex-col'>
    <div className='flex flex-1 flex-col gap-3 p-4 sm:p-5'>
      <div className='flex items-center justify-between'>
        <p className='text-[15px] font-medium text-white'>Environments</p>
        <span className='flex items-center gap-1.5 rounded-md border border-white/15 px-2.5 py-1 text-[12px]'>
          <PlusIcon className='size-3.5' />
          Add environment
        </span>
      </div>
      {ENVIRONMENTS.map((env) => (
        <div
          key={env.name}
          className={`flex items-center gap-3 rounded-xl border border-white/10 bg-white/[0.03] p-3 ${env.state === 'Offline' ? 'opacity-55' : ''}`}
        >
          <env.icon className='size-5 shrink-0 text-muted-foreground' />
          <div className='min-w-0'>
            <p className='truncate text-white'>{env.name}</p>
            <p className='flex items-center gap-1.5 text-[11px] text-muted-foreground'>
              <StatusDot tone={env.state === 'Connected' ? 'lime' : 'grey'} />
              {env.state} · {env.via}
            </p>
          </div>
          <span className='ml-auto hidden gap-1 sm:flex'>
            {env.agents.map((agent) => (
              <AgentLogo key={agent} agent={agent} />
            ))}
          </span>
          {env.name === 'build-box' ? (
            <span className='relative'>
              <span className='demo-target flex rounded-md bg-white px-2.5 py-1 text-[12px] font-medium text-black'>
                Open terminal
              </span>
              <Pointer from={{ x: -160, y: 120 }} />
            </span>
          ) : (
            <span className='rounded-md border border-white/15 px-2.5 py-1 text-[12px]'>
              {env.state === 'Offline' ? 'Retry' : 'Open terminal'}
            </span>
          )}
        </div>
      ))}
    </div>
    <div className='grid border-t border-white/10 bg-black'>
      <div className='demo-before flex h-28 items-center px-4 text-[12px] text-muted-foreground'>
        Terminal 1 · ledger-api
      </div>
      <div className='h-28 font-mono text-[12px] leading-6 demo-after'>
        <div className='flex h-8 items-center gap-4 border-b border-white/10 px-4 font-sans'>
          <span className='text-muted-foreground'>Terminal 1</span>
          <span className='text-white'>build-box</span>
        </div>
        <div className='px-4 py-1.5'>
          <p>
            <span className='text-blue'>build-box:~</span> <span className='text-lime'>❯</span> uname -sm
          </p>
          <p className='text-[#d4d4d4]'>Linux x86_64</p>
        </div>
      </div>
    </div>
  </div>
)
