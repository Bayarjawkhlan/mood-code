import { RotateCwIcon, SettingsIcon } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty'

import { GH_SETUP } from '../constants'
import type { GhProblem } from '../types'

type GhSetupProps = { problem: GhProblem; onRetry: () => void; onOpenSettings: () => void }

export const GhSetup = ({ problem, onRetry, onOpenSettings }: GhSetupProps) => {
  const setup = GH_SETUP[problem]
  return (
    <Empty className="flex-1">
      <EmptyHeader>
        <EmptyTitle>{setup.title}</EmptyTitle>
        <EmptyDescription>Issues are read through the GitHub CLI. Run this in a terminal, then retry:</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <code className="rounded-md border bg-muted px-3 py-1.5 font-mono text-[13px] select-text">
          {setup.command}
        </code>
        <div className="flex gap-2">
          <Button size="sm" variant="outline" onClick={onOpenSettings}>
            <SettingsIcon />
            Source control settings
          </Button>
          <Button size="sm" variant="outline" onClick={onRetry}>
            <RotateCwIcon />
            Retry
          </Button>
        </div>
      </EmptyContent>
    </Empty>
  )
}
