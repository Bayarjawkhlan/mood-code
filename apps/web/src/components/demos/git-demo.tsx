import { Pointer } from '@/components/app-window'
import { CheckIcon, ChevronDownIcon, GitBranchIcon, GitPullRequestIcon, SparklesIcon } from 'lucide-react'

const FILES = [
  { name: 'invoices.ts', dir: 'src/routes', mark: 'M', tone: 'text-orange' },
  { name: 'rate-limit.ts', dir: 'src/middleware', mark: 'U', tone: 'text-lime' },
  { name: 'rate-limit.test.ts', dir: 'src/middleware', mark: 'U', tone: 'text-lime' }
]

export const GitDemo = () => (
  <div className='grid h-full md:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]'>
    <div className='flex flex-col gap-3 border-white/10 p-4 md:border-r'>
      <div className='flex items-center gap-2 rounded-lg border border-white/10 px-3 py-2'>
        <GitBranchIcon className='size-3.5 text-orange' />
        rate-limit-invoices
        <ChevronDownIcon className='ml-auto size-3.5 text-muted-foreground' />
      </div>
      <div className='rounded-lg border border-white/10 p-3 text-[12px]'>
        <p className='flex items-center justify-between text-muted-foreground'>
          Message
          <SparklesIcon className='size-3.5 text-orange' />
        </p>
        <p className='mt-1.5 text-white'>Add a per-key rate limit to the invoices routes</p>
      </div>
      <div className='relative flex text-[12px] font-medium'>
        <span className='flex h-8 flex-1 items-center justify-center rounded-l-md bg-white text-black'>
          Commit & push
        </span>
        <span className='flex h-8 w-8 items-center justify-center rounded-r-md border-l border-black/20 bg-white text-black'>
          <ChevronDownIcon className='size-3.5' />
        </span>
      </div>
      <div className='flex flex-col rounded-lg border border-white/15 bg-[#141414] p-1 text-[12px]'>
        <span className='rounded px-2 py-1.5 text-muted-foreground'>Commit</span>
        <span className='rounded px-2 py-1.5 text-muted-foreground'>Push</span>
        <span className='relative'>
          <span className='demo-target flex items-center gap-2 rounded bg-blue px-2 py-1.5 font-medium text-white'>
            <GitPullRequestIcon className='size-3.5' />
            Create PR
          </span>
          <Pointer from={{ x: 170, y: 90 }} />
        </span>
      </div>
      <p className='mt-1 text-[11px] font-medium text-muted-foreground'>Changes {FILES.length}</p>
      {FILES.map((file) => (
        <div key={file.name} className='flex items-center gap-2 text-[12px]'>
          <span className='rounded-sm bg-blue px-0.5 font-mono text-[8px] font-bold text-black'>TS</span>
          <span className='truncate text-white'>{file.name}</span>
          <span className='hidden truncate text-muted-foreground sm:inline'>{file.dir}</span>
          <span className={`ml-auto font-mono ${file.tone}`}>{file.mark}</span>
        </div>
      ))}
    </div>
    <div className='hidden flex-col gap-3 p-4 md:flex'>
      <p className='text-[11px] font-medium text-muted-foreground'>Pull request</p>
      <div className='grid'>
        <div className='demo-before flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-white/15 p-8 text-center text-muted-foreground'>
          <GitPullRequestIcon className='size-5' />
          No pull request for this branch yet
        </div>
        <div className='flex flex-col gap-3 rounded-xl border border-white/15 bg-white/[0.03] p-4 demo-after'>
          <div className='flex items-center gap-2'>
            <span className='rounded-full bg-lime px-2 py-0.5 text-[11px] font-semibold text-black'>Open</span>
            <span className='font-mono text-[12px] text-muted-foreground'>#42</span>
          </div>
          <p className='text-[15px] font-medium text-white'>Add a per-key rate limit to the invoices routes</p>
          <p className='text-[12px] text-muted-foreground'>rate-limit-invoices → main · 3 files · +58 −2</p>
          <div className='flex flex-col gap-1.5 border-t border-white/10 pt-3 text-[12px]'>
            {['typecheck', 'test', 'lint'].map((check) => (
              <span key={check} className='flex items-center gap-2 text-[#d4d4d4]'>
                <CheckIcon className='size-3.5 text-lime' />
                {check}
              </span>
            ))}
          </div>
          <div className='flex gap-2 text-[12px]'>
            <span className='rounded-md bg-white px-2.5 py-1 font-medium text-black'>Merge</span>
            <span className='rounded-md border border-white/15 px-2.5 py-1 text-white'>Open on GitHub</span>
          </div>
        </div>
      </div>
      <p className='text-[12px] text-muted-foreground'>
        The thread row shows <span className='font-mono text-lime'>#42</span> once the link is in the chat.
      </p>
    </div>
  </div>
)
