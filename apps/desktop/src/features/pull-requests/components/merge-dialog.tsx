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
import { useTranslate } from '@/lib/i18n'
import type { MergeMethod, PrAction, PrDetail } from '@/lib/ipc'
import { GitMergeIcon } from 'lucide-react'
import { MERGE_METHODS } from '../constants'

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
  const [method, setMethod] = useState<MergeMethod>(allowed[0]?.id ?? 'squash')
  const [deleteBranch, setDeleteBranch] = useState(pr.merge.deleteBranch)

  const { number, baseRef, headRef } = pr
  return (
    <Dialog open onOpenChange={(open) => (open || isBusy ? null : onClose())}>
      <DialogContent className='sm:max-w-md'>
        <DialogHeader>
          <DialogTitle>{t`Merge #${number}`}</DialogTitle>
          <DialogDescription>
            <Trans>
              Merges {headRef} into {baseRef} on GitHub.
            </Trans>
          </DialogDescription>
        </DialogHeader>
        <RadioGroup
          value={method}
          onValueChange={(value) => setMethod(value as MergeMethod)}
          aria-label={t`Merge method`}
          className='gap-2.5'
        >
          {allowed.map((option) => (
            <Label key={option.id} className='gap-2 font-normal'>
              <RadioGroupItem value={option.id} />
              {translate(option.label)}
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
            onClick={() => onMerge({ type: 'merge', method, deleteBranch })}
          >
            {isBusy ? <Spinner /> : <GitMergeIcon />}
            <Trans>Merge</Trans>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
