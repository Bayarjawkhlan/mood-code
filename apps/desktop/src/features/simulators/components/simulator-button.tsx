import { SmartphoneIcon } from 'lucide-react'

import { useSettings } from '@/features/settings/store'
import { BarButton } from '@/features/shell/components/bar-button'

import { useSimulators } from '../store'
import { openSimulatorPicker } from '../utils'

export const SimulatorButton = () => {
  const isShown = useSettings((state) => state.simulatorsInTopBar)
  const isPickerOpen = useSimulators((state) => state.isPickerOpen)

  if (!isShown) return null

  return (
    <BarButton label="Open simulator" command="simulators.open" isActive={isPickerOpen} onClick={openSimulatorPicker}>
      <SmartphoneIcon />
    </BarButton>
  )
}
