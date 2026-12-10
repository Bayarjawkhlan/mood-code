import { CtaActions, SiteClaim } from '@/components/cta'
import { REPO_URL } from '@/lib/site'

const GROUND =
  'bg-[radial-gradient(40%_45%_at_20%_45%,rgb(255_107_44/0.28),transparent),radial-gradient(40%_45%_at_80%_55%,rgb(59_130_255/0.28),transparent)]'

export const Closing = () => (
  <section aria-labelledby='closing-claim' className={`screen overflow-x-clip ${GROUND}`}>
    <div className='wrap flex flex-col items-center text-center'>
      <div className='flex flex-col items-center gap-5 sm:flex-row sm:gap-7'>
        <span className='flex size-24 glass items-center justify-center rounded-[30px] sm:size-32 sm:rounded-[38px]'>
          <img src='/favicon.svg' alt='' width={80} height={80} className='size-14 sm:size-20' />
        </span>
        <span className='text-[3.5rem] leading-none font-semibold tracking-[-0.05em] text-white sm:text-[6rem] lg:text-[8rem]'>
          Mood Code
        </span>
      </div>
      <h2 id='closing-claim' className='mt-14 claim'>
        <SiteClaim />
      </h2>
      <div className='mt-10 w-full'>
        <CtaActions />
      </div>
      <a
        href={REPO_URL}
        className='mt-8 inline-flex min-h-11 items-center font-mono text-[13px] text-muted-foreground transition-colors hover:text-white'
      >
        {REPO_URL.replace('https://', '')}
      </a>
    </div>
  </section>
)
