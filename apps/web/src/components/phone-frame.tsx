import type { ReactNode } from 'react'

export const PhoneFrame = ({ children, className }: { children: ReactNode; className?: string }) => (
  <div
    className={`relative w-[260px] shrink-0 rounded-[2.6rem] border border-white/20 bg-black p-2.5 shadow-[0_30px_80px_-30px_rgb(0_0_0/0.9)] ${className ?? ''}`}
  >
    <div className='relative flex aspect-[402/874] flex-col overflow-hidden rounded-[2.1rem] bg-[#0a0a0a] text-left text-[12px] leading-normal text-white'>
      {children}
      <span aria-hidden='true' className='absolute top-2 left-1/2 h-5 w-20 -translate-x-1/2 rounded-full bg-black' />
    </div>
  </div>
)

export const PhoneStatusBar = () => (
  <div className='flex h-9 shrink-0 items-center justify-between px-6 pt-1 text-[11px] font-semibold'>
    <span>9:41</span>
    <span className='flex items-center gap-1'>
      <span className='h-2.5 w-4 rounded-[3px] border border-white/70 p-[1px]'>
        <span className='block h-full w-3/4 rounded-[1px] bg-lime' />
      </span>
    </span>
  </div>
)
