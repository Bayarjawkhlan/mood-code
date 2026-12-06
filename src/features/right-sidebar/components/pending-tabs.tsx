import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty'
import { ScrollArea } from '@/components/ui/scroll-area'
import { GitView } from '@/features/git/components/git-view'

import type { RightSidebarTabProps } from '../types'

const PendingTab = ({ title, description }: { title: string; description: string }) => (
  <Empty className="flex-1 justify-start gap-2 p-4 pt-8">
    <EmptyHeader>
      <EmptyTitle className="text-[13px]">{title}</EmptyTitle>
      <EmptyDescription className="text-[12px]">{description}</EmptyDescription>
    </EmptyHeader>
  </Empty>
)

export const SearchTab = () => (
  <PendingTab title="Search" description="Searching across the project's files is coming soon." />
)

export const ScriptsTab = () => (
  <PendingTab title="Scripts" description="Saved commands for this project, like pnpm dev, are coming soon." />
)

export const GitTab = ({ location }: RightSidebarTabProps) =>
  location.project ? (
    <ScrollArea className="min-h-0 flex-1 [&_[data-slot=scroll-area-viewport]>div]:block!">
      <GitView project={location.project} />
    </ScrollArea>
  ) : (
    <PendingTab title="No git here" description="This session runs in a scratch folder, outside any repository." />
  )
