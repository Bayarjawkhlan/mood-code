import { Trans, useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { changedFields, changedGroups, defaultsOf } from '../changed'
import { applyWithUndo } from '../reset'
import { DEFAULT_SETTINGS, useSettings } from '../store'
import { SettingsDiff } from './settings-diff'

type ResetAllDialogProps = { open: boolean; onOpenChange: (open: boolean) => void; onReset: () => void }

export const ResetAllDialog = ({ open, onOpenChange, onReset }: ResetAllDialogProps) => (
  <Dialog open={open} onOpenChange={onOpenChange}>
    {open ? <ResetAllContent onReset={onReset} onClose={() => onOpenChange(false)} /> : null}
  </Dialog>
)

const ResetAllContent = ({ onReset, onClose }: { onReset: () => void; onClose: () => void }) => {
  const { t } = useLingui()
  const [settings] = useState(() => useSettings.getState())

  const handleReset = () => {
    applyWithUndo(defaultsOf(changedFields(settings)), t`Settings restored to defaults`)
    onReset()
    onClose()
  }

  return (
    <DialogContent className='sm:max-w-xl'>
      <DialogHeader>
        <DialogTitle>
          <Trans>Reset all settings?</Trans>
        </DialogTitle>
        <DialogDescription>
          <Trans>These go back to their defaults. Accounts, projects, keybindings and your own themes stay.</Trans>
        </DialogDescription>
      </DialogHeader>
      <SettingsDiff groups={changedGroups(settings)} from={settings} to={DEFAULT_SETTINGS} />
      <DialogFooter>
        <DialogClose asChild>
          <Button variant='ghost'>
            <Trans>Cancel</Trans>
          </Button>
        </DialogClose>
        <Button variant='destructive' onClick={handleReset}>
          <Trans>Reset all</Trans>
        </Button>
      </DialogFooter>
    </DialogContent>
  )
}
