import { Trans } from '@lingui/react/macro'

import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty'
import { ScrollArea } from '@/components/ui/scroll-area'
import type { RightSidebarTabProps } from '@/features/right-sidebar/types'

import { ScriptList } from './script-list'

export const ScriptsTab = ({ location }: RightSidebarTabProps) =>
  location.project ? (
    <ScrollArea className="min-h-0 flex-1 [&_[data-slot=scroll-area-viewport]>div]:block!">
      <div className="flex flex-col gap-0.5 p-1.5">
        <ScriptList project={location.project} canRun />
      </div>
    </ScrollArea>
  ) : (
    <Empty className="flex-1 justify-start gap-2 p-4 pt-8">
      <EmptyHeader>
        <EmptyTitle className="text-[13px]">
          <Trans>Scripts belong to a project</Trans>
        </EmptyTitle>
        <EmptyDescription className="text-[12px]">
          <Trans>This thread runs in a scratch folder. Pick a project above to see and run its scripts.</Trans>
        </EmptyDescription>
      </EmptyHeader>
    </Empty>
  )
