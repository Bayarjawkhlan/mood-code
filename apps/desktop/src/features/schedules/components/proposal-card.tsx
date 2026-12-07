import { Trans, useLingui } from '@lingui/react/macro'

import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

import { lineDiff, resolveProposal } from '../utils'

const LINE_STYLE = {
  same: 'text-muted-foreground',
  added: 'bg-git-added/10 text-git-added',
  removed: 'bg-git-deleted/10 text-git-deleted line-through decoration-git-deleted/40'
} as const

const LINE_MARK = { same: ' ', added: '+', removed: '-' } as const

type ProposalCardProps = {
  scheduleId: string
  current: string
  proposed: string
}

export const ProposalCard = ({ scheduleId, current, proposed }: ProposalCardProps) => {
  const { t } = useLingui()
  const lines = lineDiff(current.trimEnd(), proposed.trimEnd())
  return (
    <section aria-label={t`Proposed instructions`} className="flex flex-col gap-2 rounded-lg border bg-card p-3">
      <div className="flex items-center gap-2">
        <h2 className="text-[13px] font-medium">
          <Trans>Proposed changes to the instructions</Trans>
        </h2>
        <div className="ml-auto flex gap-1.5">
          <Button size="sm" variant="ghost" onClick={() => void resolveProposal(scheduleId, false)}>
            <Trans>Discard</Trans>
          </Button>
          <Button size="sm" onClick={() => void resolveProposal(scheduleId, true)}>
            <Trans>Apply</Trans>
          </Button>
        </div>
      </div>
      <pre className="max-h-72 overflow-auto rounded-md bg-muted/40 py-1.5 font-mono text-xs leading-5">
        {lines.map((line, index) => (
          <div key={index} className={cn('px-2 whitespace-pre-wrap', LINE_STYLE[line.kind])}>
            <span className="mr-2 select-none opacity-60">{LINE_MARK[line.kind]}</span>
            {line.text || ' '}
          </div>
        ))}
      </pre>
    </section>
  )
}
