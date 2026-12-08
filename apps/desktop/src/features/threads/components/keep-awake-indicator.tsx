import { useLingui } from '@lingui/react/macro'
import { useSettingsDialog } from '@/features/settings/store'
import { BarButton } from '@/features/shell/components/bar-button'
import { CoffeeIcon } from 'lucide-react'
import { useKeepAwake } from '../store'

export const KeepAwakeIndicator = () => {
  const { t } = useLingui()
  const isHeld = useKeepAwake((state) => state.isHeld)

  if (!isHeld) return null

  return (
    <BarButton
      label={t`Keeping this Mac awake while agents work`}
      onClick={() => useSettingsDialog.getState().open('general')}
    >
      <CoffeeIcon />
    </BarButton>
  )
}
