import type { ReactNode } from 'react'

type DetailSectionProps = { title: string; action?: ReactNode; children: ReactNode }

export const DetailSection = ({ title, action, children }: DetailSectionProps) => (
  <section aria-label={title} className='flex flex-col gap-2'>
    <div className='flex min-h-7 items-center justify-between gap-2 px-1'>
      <h4 className='text-xs font-medium text-muted-foreground'>{title}</h4>
      {action}
    </div>
    <div className='divide-y rounded-lg border'>{children}</div>
  </section>
)
