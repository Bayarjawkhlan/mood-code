import type { ReactNode } from 'react'

type EditorSectionProps = { title: string; hint?: ReactNode; children: ReactNode }

export const EditorSection = ({ title, hint, children }: EditorSectionProps) => (
  <section aria-label={title} className='flex flex-col gap-3'>
    <div className='flex items-center gap-3'>
      <h2 className='label'>{title}</h2>
      <span aria-hidden className='h-px flex-1 bg-line' />
    </div>
    {hint ? <p className='text-[12px] text-muted-foreground'>{hint}</p> : null}
    {children}
  </section>
)

type EditorFieldProps = { label: string; htmlFor?: string; hint?: ReactNode; children: ReactNode }

export const EditorField = ({ label, htmlFor, hint, children }: EditorFieldProps) => (
  <div className='flex min-w-0 flex-col gap-1.5'>
    <label htmlFor={htmlFor} className='text-[12.5px] text-fg2'>
      {label}
    </label>
    {children}
    {hint ? <p className='text-[12px] text-muted-foreground'>{hint}</p> : null}
  </div>
)

// A choice with its explanation on the left and one control on the right.
export const EditorRow = ({ label, htmlFor, hint, children }: EditorFieldProps) => (
  <div className='flex flex-wrap items-center gap-x-6 gap-y-2 border-b border-line py-2.5 last:border-b-0'>
    <div className='flex min-w-52 flex-1 flex-col gap-0.5'>
      <label htmlFor={htmlFor} className='text-[13px] text-foreground'>
        {label}
      </label>
      {hint ? <p className='text-[12px] text-muted-foreground'>{hint}</p> : null}
    </div>
    <div className='flex shrink-0 items-center gap-1.5'>{children}</div>
  </div>
)
