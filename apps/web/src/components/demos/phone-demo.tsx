import { AgentLogo } from '@/components/agent-logo'
import { Pointer, StatusDot } from '@/components/app-window'
import { PhoneFrame } from '@/components/phone-frame'
import { ChevronLeftIcon, LaptopIcon, LockIcon, TerminalIcon } from 'lucide-react'

export const PhoneDemo = () => (
  <div className='flex h-full items-center justify-center gap-10 p-4'>
    <div className='hidden max-w-56 flex-col gap-3 lg:flex'>
      <div className='flex items-center gap-3 rounded-xl border border-white/10 bg-white/[0.03] p-3'>
        <LaptopIcon className='size-5 text-white' />
        <div>
          <p className='text-white'>MacBook Pro</p>
          <p className='text-[11px] text-muted-foreground'>Window hidden</p>
        </div>
      </div>
      <p className='flex items-center gap-2 self-center rounded-full border border-lime/40 px-2.5 py-1 font-mono text-[11px] text-lime'>
        <LockIcon className='size-3' />
        direct, encrypted
      </p>
      <p className='text-center text-[11px] text-muted-foreground'>LAN or Tailscale. No relay server.</p>
    </div>
    <PhoneFrame className='scale-[0.86] sm:scale-100'>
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
        <div className='grid'>
          <div className='demo-before rounded-2xl border border-orange/60 bg-orange/[0.08] p-3'>
            <p className='flex items-center gap-1.5 font-medium text-orange'>
              <TerminalIcon className='size-3.5' />
              Run a command?
            </p>
            <p className='mt-2 rounded-lg bg-black px-2 py-1.5 font-mono text-[11px]'>git push origin fix-rounding</p>
            <div className='mt-3 grid grid-cols-2 gap-2'>
              <span className='relative'>
                <span className='demo-target flex h-9 items-center justify-center rounded-xl bg-white font-medium text-black'>
                  Allow
                </span>
                <Pointer from={{ x: 110, y: 120 }} />
              </span>
              <span className='flex h-9 items-center justify-center rounded-xl border border-white/15'>Deny</span>
            </div>
          </div>
          <div className='flex flex-col gap-2 demo-after'>
            <p className='rounded-lg border border-lime/40 bg-lime/10 px-2.5 py-1.5 font-mono text-[11px] text-lime'>
              Pushed to origin/fix-rounding
            </p>
            <p className='flex items-center gap-2 text-[11px] text-muted-foreground'>
              <StatusDot tone='lime' pulse />
              Working 1m 10s
            </p>
          </div>
        </div>
        <div className='mt-auto rounded-2xl border border-white/15 px-3 py-2.5 text-muted-foreground'>
          Message Codex
        </div>
      </div>
    </PhoneFrame>
  </div>
)
