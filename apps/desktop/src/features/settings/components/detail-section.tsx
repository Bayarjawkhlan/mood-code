import type { ReactNode } from 'react'

type DetailSectionProps = { title: string; action?: ReactNode; children: ReactNode }

export const DetailSection = ({ title, action, children }: DetailSectionProps) => (
  <section aria-label={title} className='flex flex-col gap-2'>
    <div className='flex min-h-7 items-center gap-3'>
      <h4 className='label'>{title}</h4>
      <span aria-hidden className='h-px flex-1 bg-line' />
      {action}
    </div>
    <div className='rounded-sm border border-line *:border-b *:border-line *:px-4 [&>*:last-child]:border-b-0'>
      {children}
    </div>
  </section>
)
