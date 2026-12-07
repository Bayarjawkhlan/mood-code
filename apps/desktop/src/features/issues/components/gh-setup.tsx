import { Trans } from '@lingui/react/macro'
import { RotateCwIcon, SettingsIcon } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty'
import { useTranslate } from '@/lib/i18n'

import { GH_SETUP } from '../constants'
import type { GhProblem } from '../types'

type GhSetupProps = { problem: GhProblem; onRetry: () => void; onOpenSettings: () => void }

export const GhSetup = ({ problem, onRetry, onOpenSettings }: GhSetupProps) => {
  const translate = useTranslate()
  const setup = GH_SETUP[problem]
  return (
    <Empty className="flex-1">
      <EmptyHeader>
        <EmptyTitle>{translate(setup.title)}</EmptyTitle>
        <EmptyDescription>
          <Trans>Issues are read through the GitHub CLI. Run this in a terminal, then retry:</Trans>
        </EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <code className="rounded-md border bg-muted px-3 py-1.5 font-mono text-[13px] select-text">
          {setup.command}
        </code>
        <div className="flex gap-2">
          <Button size="sm" variant="outline" onClick={onOpenSettings}>
            <SettingsIcon />
            <Trans>Source control settings</Trans>
          </Button>
          <Button size="sm" variant="outline" onClick={onRetry}>
            <RotateCwIcon />
            <Trans>Retry</Trans>
          </Button>
        </div>
      </EmptyContent>
    </Empty>
  )
}
