import type { CSSProperties, ReactNode } from 'react'
import { AppWindow } from '@/components/app-window'
import { INBOX_THREADS, InboxDemo, ThreadView } from '@/components/demos/inbox-demo'
import { Screenshot } from '@/components/screenshot'
import type { ShotId } from '@/lib/shots'

const STACK: ReadonlyArray<ShotId> = ['inbox-thread-1', 'inbox-thread-2', 'inbox-thread-3']

const frame = (title: string, content: ReactNode) => (
  <AppWindow title={title}>
    <div className='h-[340px] overflow-hidden sm:h-[440px] lg:h-full'>{content}</div>
  </AppWindow>
)

export const InboxMoment = () => (
  <section
    id='inbox'
    aria-labelledby='inbox-heading'
    data-scroll-moment='inbox'
    className='inbox-moment scroll-mt-16 border-t border-white/10'
  >
    <div className='inbox-pin'>
      <div className='wrap grid gap-10 py-24 md:py-28 lg:grid-cols-[minmax(0,24rem)_minmax(0,1fr)] lg:items-center lg:gap-16'>
        <div>
          <p className='mb-4 font-mono text-sm font-medium text-orange'>Inbox</p>
          <h2 id='inbox-heading' className='h-section lg:text-5xl'>
            Ten threads running, and you see who needs you
          </h2>
          <p className='mt-5 text-lg text-pretty text-muted-foreground'>
            Threads from every project and computer land in one list: Needs you, Working and Done, unread. A reply stays
            unread until you open it.
          </p>
        </div>
        <div className='relative'>
          <div aria-hidden='true' className='inbox-deck pointer-events-none absolute inset-0'>
            {STACK.map((id, index) => {
              const thread = INBOX_THREADS[index]
              return (
                <div key={id} className='inbox-card absolute inset-0' style={{ '--i': index } as CSSProperties}>
                  <Screenshot
                    id={id}
                    standIn={thread ? frame(thread.project, <ThreadView thread={thread} />) : null}
                    className='size-full'
                  />
                </div>
              )
            })}
          </div>
          <div className='inbox-final'>
            <Screenshot id='inbox' standIn={frame('Inbox', <InboxDemo />)} />
          </div>
        </div>
      </div>
    </div>
  </section>
)
