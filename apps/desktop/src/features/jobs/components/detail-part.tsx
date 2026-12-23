import type { ReactNode } from 'react'

type DetailPartProps = { title: string; action?: ReactNode; children: ReactNode }

export const DetailPart = ({ title, action, children }: DetailPartProps) => (
  <section aria-label={title} className='flex flex-col gap-2'>
    <div className='flex items-center gap-2.5'>
      <h3 className='label'>{title}</h3>
      <span aria-hidden className='h-px flex-1 bg-line' />
      {action}
    </div>
    {children}
  </section>
)

type TextButtonProps = { onClick: () => void; label?: string; children: ReactNode }

export const TextButton = ({ onClick, label, children }: TextButtonProps) => (
  <button
    type='button'
    aria-label={label}
    onClick={onClick}
    className='shrink-0 rounded-[2px] text-[12px] text-muted-foreground underline focus-ring hover:text-foreground'
  >
    {children}
  </button>
)
