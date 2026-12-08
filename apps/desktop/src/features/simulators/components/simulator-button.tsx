import { useLingui } from '@lingui/react/macro'
import { useSettings } from '@/features/settings/store'
import { BarButton } from '@/features/shell/components/bar-button'
import { SmartphoneIcon } from 'lucide-react'
import { useSimulators } from '../store'
import { openSimulatorPicker } from '../utils'

export const SimulatorButton = () => {
  const { t } = useLingui()
  const isShown = useSettings((state) => state.simulatorsInTopBar)
  const isPickerOpen = useSimulators((state) => state.isPickerOpen)

  if (!isShown) return null

  return (
    <BarButton
      label={t`Open simulator`}
      command='simulators.open'
      isActive={isPickerOpen}
      onClick={openSimulatorPicker}
    >
      <SmartphoneIcon />
    </BarButton>
  )
}
