import { plural } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { Spinner } from '@/components/ui/spinner'
import { leavesOutCredits } from '@/features/git/utils'
import { useSettings } from '@/features/settings/store'
import { useTranslate } from '@/lib/i18n'
import type { MergeMethod, PrAction, PrDetail } from '@/lib/ipc'
import { GitMergeIcon } from 'lucide-react'
import { MERGE_METHODS } from '../constants'
import { startMethod } from '../merge-method'

type MergeDialogProps = {
  pr: PrDetail
  isBusy: boolean
  onMerge: (action: Extract<PrAction, { type: 'merge' }>) => void
  onClose: () => void
}

export const MergeDialog = ({ pr, isBusy, onMerge, onClose }: MergeDialogProps) => {
  const { t } = useLingui()
  const translate = useTranslate()

  const allowed = MERGE_METHODS.filter((method) => pr.merge[method.id])
  const [method, setMethod] = useState<MergeMethod>(() => {
    const { mergeWith, lastMergeMethod } = useSettings.getState()
    return startMethod(
      allowed.map((option) => option.id),
      mergeWith,
      lastMergeMethod
    )
  })
  const [deleteBranch, setDeleteBranch] = useState(pr.merge.deleteBranch)

  const { number, baseRef, headRef } = pr
  const commits = pr.timeline.filter((entry) => entry.type === 'commit').length
  const describe = (id: MergeMethod) => {
    switch (id) {
      case 'squash':
        return plural(commits, {
          one: `# commit becomes one on ${baseRef}`,
          other: `# commits become one on ${baseRef}`
        })
      case 'merge':
        return t`Keeps every commit and adds a merge commit`
      case 'rebase':
        return t`Replays the commits on top of ${baseRef}`
    }
  }
  return (
    <Dialog open onOpenChange={(open) => (open || isBusy ? null : onClose())}>
      <DialogContent className='sm:max-w-md'>
        <DialogHeader>
          <DialogTitle>{t`Merge #${number}`}</DialogTitle>
          <DialogDescription>
            {plural(commits, {
              one: `# commit from ${headRef} into ${baseRef}.`,
              other: `# commits from ${headRef} into ${baseRef}.`
            })}
          </DialogDescription>
        </DialogHeader>
        <RadioGroup
          value={method}
          onValueChange={(value) => setMethod(value as MergeMethod)}
          aria-label={t`Merge method`}
          className='gap-2'
        >
          {allowed.map((option) => (
            <Label
              key={option.id}
              className='items-start gap-3 rounded-[3px] border p-3 font-normal has-data-[state=checked]:border-foreground/60'
            >
              <RadioGroupItem value={option.id} className='mt-0.5' />
              <span className='flex flex-col gap-0.5'>
                <span className='text-[13px] text-foreground'>{translate(option.label)}</span>
                <span className='text-xs text-muted-foreground'>{describe(option.id)}</span>
              </span>
            </Label>
          ))}
        </RadioGroup>
        <Label className='gap-2 font-normal'>
          <Checkbox checked={deleteBranch} onCheckedChange={(checked) => setDeleteBranch(checked === true)} />
          <Trans>Delete the branch after merging</Trans>
        </Label>
        <DialogFooter>
          <Button variant='outline' disabled={isBusy} onClick={onClose}>
            <Trans>Cancel</Trans>
          </Button>
          <Button
            disabled={isBusy || allowed.length === 0}
            onClick={() => onMerge({ type: 'merge', method, deleteBranch, leaveOutCredits: leavesOutCredits() })}
          >
            {isBusy ? <Spinner /> : <GitMergeIcon />}
            <Trans>Merge</Trans>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
