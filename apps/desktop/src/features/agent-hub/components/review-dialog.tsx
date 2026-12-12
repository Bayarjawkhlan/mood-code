import { Plural, Trans } from '@lingui/react/macro'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { shortPath } from '@/features/skills/filter'
import type { DiffLine, PlanOp } from '@/lib/ipc'
import { cn } from '@/lib/utils'
import { FilePenIcon, FilePlusIcon, LinkIcon, RefreshCwIcon } from 'lucide-react'
import { useHub } from '../store'
import { approvePlan, discardPlan } from '../utils'
import { AgentTag } from './agent-tag'

const OpIcon = ({ op }: { op: PlanOp }) => {
  const className = 'size-4 shrink-0 text-fg2'
  switch (op.type) {
    case 'create':
      return <FilePlusIcon className={className} />
    case 'edit':
      return <FilePenIcon className={className} />
    case 'link':
      return <LinkIcon className={className} />
    case 'replace':
      return <RefreshCwIcon className={className} />
  }
}

const OpTitle = ({ op, home }: { op: PlanOp; home: string }) => {
  const path = shortPath(op.path, home)
  switch (op.type) {
    case 'create':
      return <Trans>Create {path}</Trans>
    case 'edit':
      return <Trans>Edit {path}</Trans>
    case 'link': {
      const target = shortPath(op.target, home)
      return (
        <Trans>
          Link {path} to {target}
        </Trans>
      )
    }
    case 'replace': {
      const target = shortPath(op.target, home)
      return (
        <Trans>
          Move the copy at {path} to the Trash and link it to {target}
        </Trans>
      )
    }
  }
}

const MARKS: Record<DiffLine['kind'], string> = { same: ' ', add: '+', remove: '-', gap: '⋯' }

const Diff = ({ lines }: { lines: ReadonlyArray<DiffLine> }) => (
  <pre className='max-h-56 overflow-auto rounded-sm border border-line bg-panel py-1 font-mono text-[11.5px] leading-5'>
    {lines.map((line, index) => (
      <div
        key={index}
        className={cn(
          'px-2 whitespace-pre-wrap',
          line.kind === 'add' && 'bg-ok/10 text-ok',
          line.kind === 'remove' && 'bg-bad/10 text-bad',
          line.kind === 'gap' && 'text-muted-foreground'
        )}
      >
        {MARKS[line.kind]} {line.text}
      </div>
    ))}
  </pre>
)

export const ReviewDialog = () => {
  const plan = useHub((state) => state.plan)
  const home = useHub((state) => state.agents?.home ?? '')

  const [isApplying, setIsApplying] = useState(false)

  const handleApprove = async () => {
    setIsApplying(true)
    await approvePlan()
    setIsApplying(false)
  }

  const count = plan?.ops.length ?? 0
  return (
    <Dialog open={plan !== null} onOpenChange={(isOpen) => (isOpen ? null : discardPlan())}>
      <DialogContent className='sm:max-w-2xl'>
        <DialogHeader>
          <DialogTitle>
            <Trans>Review the changes</Trans>
          </DialogTitle>
          <DialogDescription>
            <Trans>Nothing is written until you approve. Every file is backed up first.</Trans>
          </DialogDescription>
        </DialogHeader>
        <ul className='flex max-h-[55vh] flex-col gap-3 overflow-y-auto'>
          {plan?.ops.map((op) => (
            <li key={`${op.type}:${op.path}`} className='flex flex-col gap-1.5'>
              <div className='flex items-start gap-2 text-[12.5px]'>
                <OpIcon op={op} />
                <span className='min-w-0 flex-1 font-mono text-[11.5px] break-all'>
                  <OpTitle op={op} home={home} />
                </span>
                {op.agent ? <AgentTag id={op.agent} /> : null}
              </div>
              {op.type === 'create' || op.type === 'edit' ? <Diff lines={op.diff} /> : null}
            </li>
          ))}
          {plan?.skipped.map(({ path, reason }) => (
            <li key={`skipped:${path}`} className='flex flex-col gap-0.5 text-[12px] text-muted-foreground'>
              <span className='font-mono text-[11.5px] break-all'>{shortPath(path, home)}</span>
              <span>
                <Trans>Skipped: {reason}</Trans>
              </span>
            </li>
          ))}
          {count === 0 && (plan?.skipped.length ?? 0) === 0 ? (
            <li className='text-[12.5px] text-muted-foreground'>
              <Trans>Nothing to change. Everything is already in place.</Trans>
            </li>
          ) : null}
        </ul>
        <DialogFooter>
          <Button variant='secondary' onClick={discardPlan}>
            <Trans>Cancel</Trans>
          </Button>
          <Button disabled={count === 0 || isApplying} onClick={() => void handleApprove()}>
            <Plural value={count} one='Approve # change' other='Approve # changes' />
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
