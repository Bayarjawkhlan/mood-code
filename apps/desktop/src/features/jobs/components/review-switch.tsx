import { Trans } from '@lingui/react/macro'
import { Switch } from '@/components/ui/switch'

type ReviewSwitchProps = { checked: boolean; onChange: (checked: boolean) => void }

export const ReviewSwitch = ({ checked, onChange }: ReviewSwitchProps) => (
  <label className='flex w-fit items-center gap-2 text-fg2'>
    <Trans context='Job stage'>Review</Trans>
    <Switch size='sm' checked={checked} onCheckedChange={onChange} />
  </label>
)
