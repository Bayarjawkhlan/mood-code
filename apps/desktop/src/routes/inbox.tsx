import { createFileRoute } from '@tanstack/react-router'
import { InboxView } from '@/features/inbox/components/inbox-view'

export const Route = createFileRoute('/inbox')({ component: Page })

function Page() {
  return (
    <div className='flex h-full min-w-0 justify-center bg-background'>
      <div className='flex h-full w-full max-w-3xl min-w-0 flex-col px-4 pt-4'>
        <InboxView />
      </div>
    </div>
  )
}
