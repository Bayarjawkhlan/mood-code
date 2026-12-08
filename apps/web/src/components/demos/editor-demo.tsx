import type { ReactNode } from 'react'
import { Pointer } from '@/components/app-window'
import { XIcon } from 'lucide-react'

const k = (text: string) => <span className='text-[#ff7ab8]'>{text}</span>
const s = (text: string) => <span className='text-lime'>{text}</span>
const f = (text: string) => <span className='text-[#5cc8ff]'>{text}</span>
const t = (text: string) => <span className='text-[#ffc247]'>{text}</span>

type Line = { kind: 'same' | 'added' | 'deleted'; number: number | null; code: ReactNode }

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
    kind: 'added',
    number: 2,
    code: (
      <>
        {k('import')} {'{ rateLimit }'} {k('from')} {s("'../middleware/rate-limit'")}
      </>
    )
  },
  { kind: 'same', number: 3, code: '' },
  {
    kind: 'same',
    number: 4,
    code: (
      <>
        {k('const')} {t('Invoice')} = z.{f('object')}({'{'}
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
    number: 5,
    code: (
      <>
        {'  '}amountCents: z.{f('number')}().{f('int')}(),
      </>
    )
  },
  { kind: 'same', number: 6, code: '})' },
  { kind: 'same', number: 7, code: '' },
  {
    kind: 'added',
    number: 8,
    code: (
      <>
        invoices.{f('use')}({s("'*'")}, {f('rateLimit')}({t('60')}))
      </>
    )
  }
]

const ROW = {
  same: '',
  added: 'bg-lime/10 shadow-[inset_2px_0_0_var(--lime)]',
  deleted: 'bg-red/10 shadow-[inset_2px_0_0_var(--red)]'
} as const

export const EditorDemo = () => (
  <div className='flex h-full flex-col'>
    <div className='flex h-9 items-center border-b border-white/10 bg-black text-[12px]'>
      <div className='flex h-full items-center gap-2 border-r border-white/10 bg-[#0a0a0a] px-4 text-white'>
        invoices.ts <span className='text-muted-foreground'>(diff)</span>
        <XIcon className='size-3 text-muted-foreground' />
      </div>
      <div className='hidden h-full items-center px-4 text-muted-foreground sm:flex'>rate-limit.ts</div>
    </div>
    <pre className='flex-1 overflow-hidden py-3 font-mono text-[12px] leading-6 text-[#e5e5e5]'>
      <code>
        {LINES.map((line, index) => (
          <div key={index} className={`flex pr-6 ${ROW[line.kind]}`}>
            <span className='w-10 shrink-0 pr-3 text-right text-white/30 select-none'>{line.number ?? ''}</span>
            <span className='whitespace-pre'>{line.code}</span>
          </div>
        ))}
      </code>
    </pre>
    <div className='border-t border-white/10 bg-black'>
      <div className='flex h-8 items-center gap-4 border-b border-white/10 px-4 text-[12px]'>
        <span className='text-white'>Terminal 1</span>
        <span className='text-muted-foreground'>Terminal 2</span>
      </div>
      <div className='px-4 py-3 font-mono text-[12px] leading-6'>
        <p className='text-muted-foreground'>
          <span className='text-blue'>~/ledger-api</span> <span className='text-orange'>rate-limit-invoices</span>
        </p>
        <div className='grid'>
          <p className='demo-before'>
            <span className='text-lime'>❯</span> pnpm te
            <span className='relative text-white/35'>
              st invoices
              <span className='demo-target absolute inset-0' />
              <Pointer from={{ x: 120, y: -90 }} />
            </span>
            <span className='ml-3 rounded border border-white/15 px-1 text-[10px] text-muted-foreground'>→</span>
          </p>
          <div className='demo-after'>
            <p>
              <span className='text-lime'>❯</span> pnpm test invoices
            </p>
            <p className='text-lime'>✓ 12 tests passed</p>
          </div>
        </div>
      </div>
    </div>
  </div>
)
