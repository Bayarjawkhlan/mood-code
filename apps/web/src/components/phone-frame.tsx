import type { ReactNode } from 'react'

export const PhoneFrame = ({ children, className }: { children?: ReactNode; className?: string }) => (
  <div className={`relative w-[260px] shrink-0 glass rounded-[2.6rem] p-2.5 ${className ?? ''}`}>
    <div className='relative flex aspect-[402/874] flex-col overflow-hidden rounded-[2.1rem] bg-[#0a0a0a] text-left text-[12px] leading-normal text-white'>
      {children}
      <span aria-hidden='true' className='absolute top-2 left-1/2 h-5 w-20 -translate-x-1/2 rounded-full bg-black' />
    </div>
  </div>
)
