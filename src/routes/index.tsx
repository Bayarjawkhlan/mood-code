import { createFileRoute } from '@tanstack/react-router'
import { MessagesSquareIcon } from 'lucide-react'

import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'

export const Route = createFileRoute('/')({ component: Page })

function Page() {
  return (
    <Empty className="h-full">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <MessagesSquareIcon />
        </EmptyMedia>
        <EmptyTitle>No session selected</EmptyTitle>
        <EmptyDescription>
          Add a project folder in the sidebar, then hover it and press + to start a Claude or Codex session.
        </EmptyDescription>
      </EmptyHeader>
    </Empty>
  )
}
