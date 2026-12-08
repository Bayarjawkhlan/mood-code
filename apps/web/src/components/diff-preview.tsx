import type { ReactNode } from 'react'
import { XIcon } from 'lucide-react'

type Line = { kind: 'same' | 'added' | 'deleted'; number: number | null; code: ReactNode }

const k = (text: string) => <span className='text-keyword'>{text}</span>
const s = (text: string) => <span className='text-string'>{text}</span>
const f = (text: string) => <span className='text-accent'>{text}</span>
const t = (text: string) => <span className='text-type'>{text}</span>

const LINES: ReadonlyArray<Line> = [
  {
    kind: 'same',
    number: 1,
    code: (
      <>
        {k('import')} {'{ Hono }'} {k('from')} {s("'hono'")}
      </>
    )
  },
  {
    kind: 'same',
    number: 2,
    code: (
      <>
        {k('import')} {'{ z }'} {k('from')} {s("'zod'")}
      </>
    )
  },
  { kind: 'same', number: 3, code: '' },
  {
    kind: 'same',
    number: 4,
    code: (
      <>
        {k('import')} {'{ db }'} {k('from')} {s("'../db'")}
      </>
    )
  },
  {
    kind: 'added',
    number: 5,
    code: (
      <>
        {k('import')} {'{ rateLimit }'} {k('from')} {s("'../middleware/rate-limit'")}
      </>
    )
  },
  { kind: 'same', number: 6, code: '' },
  {
    kind: 'same',
    number: 7,
    code: (
      <>
        {k('const')} {t('Invoice')} = z.{f('object')}({'{'}
      </>
    )
  },
  {
    kind: 'same',
    number: 8,
    code: (
      <>
        {'  '}customerId: z.{f('string')}(),
      </>
    )
  },
  {
    kind: 'deleted',
    number: null,
    code: (
      <>
        {'  '}amount: z.{f('number')}(),
      </>
    )
  },
  {
    kind: 'added',
    number: 9,
    code: (
      <>
        {'  '}amountCents: z.{f('number')}().{f('int')}().{f('positive')}(),
      </>
    )
  },
  {
    kind: 'same',
    number: 10,
    code: (
      <>
        {'  '}currency: z.{f('enum')}([{s("'USD'")}, {s("'EUR'")}, {s("'GBP'")}])
      </>
    )
  },
  { kind: 'same', number: 11, code: '})' },
  { kind: 'same', number: 12, code: '' },
  {
    kind: 'same',
    number: 13,
    code: (
      <>
        {k('export const')} invoices = {k('new')} {t('Hono')}()
      </>
    )
  },
  { kind: 'added', number: 14, code: '' },
  {
    kind: 'added',
    number: 15,
    code: (
      <>
        invoices.{f('use')}({s("'*'")}, {f('rateLimit')}(<span className='text-type'>60</span>))
      </>
    )
  }
]

const ROW = {
  same: '',
  added: 'bg-string/10 shadow-[inset_2px_0_0_var(--string)]',
  deleted: 'bg-deleted/10 shadow-[inset_2px_0_0_var(--deleted)]'
} as const

export const DiffPreview = () => (
  <div className='overflow-hidden rounded-xl border bg-background shadow-[0_24px_64px_-24px_rgb(0_0_0/0.6)]'>
    <div className='flex h-10 items-center border-b bg-card text-[13px]' aria-hidden='true'>
      <div className='flex h-full items-center gap-2 border-r bg-background px-4 text-primary'>
        invoices.ts <span className='text-muted-foreground'>(diff)</span>
        <XIcon className='size-3.5 text-muted-foreground' />
      </div>
      <div className='flex h-full items-center px-4 text-muted-foreground'>rate-limit.ts</div>
    </div>
    <pre className='overflow-x-auto py-3 font-mono text-[12.5px] leading-6 text-foreground sm:text-[13px]'>
      <code>
        {LINES.map((line, index) => (
          <div key={index} className={`flex pr-6 ${ROW[line.kind]}`}>
            <span className='w-12 shrink-0 pr-4 text-right text-[#495162] select-none'>{line.number ?? ''}</span>
            <span className='whitespace-pre'>{line.code}</span>
          </div>
        ))}
      </code>
    </pre>
  </div>
)
