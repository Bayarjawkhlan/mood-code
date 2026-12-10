import type { CSSProperties } from 'react'
import { Screenshot } from '@/components/screenshot'
import type { ShotId } from '@/lib/shots'

const STACK: ReadonlyArray<ShotId> = ['inbox-thread-1', 'inbox-thread-2', 'inbox-thread-3']

export const InboxMoment = () => (
  <section id='inbox' aria-labelledby='inbox-heading' data-scroll-moment='inbox' className='inbox-moment scroll-mt-16'>
    <div className='inbox-pin wrap'>
      <div className='grid w-full gap-10 py-16 sm:py-24 lg:grid-cols-12 lg:items-center lg:gap-x-6'>
        <div className='min-w-0 lg:col-span-5'>
          <p className='mb-4 font-mono text-sm font-medium text-orange'>Inbox</p>
          <h2 id='inbox-heading' className='h-section'>
            The Inbox shows which agent thread needs you
          </h2>
          <p className='mt-5 text-base text-pretty text-muted-foreground sm:text-lg'>
            Threads from every project and computer land in one list: Needs you, Working and Done, unread. A reply stays
            unread until you open it.
          </p>
        </div>
        <div className='relative min-w-0 lg:col-span-7'>
          <div aria-hidden='true' className='inbox-deck pointer-events-none absolute inset-0'>
            {STACK.map((id, index) => (
              <div key={id} className='inbox-card absolute inset-0' style={{ '--i': index } as CSSProperties}>
                <Screenshot id={id} className='size-full' />
              </div>
            ))}
          </div>
          <div className='inbox-final'>
            <Screenshot id='inbox' />
          </div>
        </div>
      </div>
    </div>
  </section>
)
