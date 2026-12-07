import { useLingui } from '@lingui/react/macro'
import { RadioTowerIcon } from 'lucide-react'

import { useSettingsDialog } from '@/features/settings/store'
import { BarButton } from '@/features/shell/components/bar-button'

import { useRemote } from '../store'

export const RemoteIndicator = () => {
  const { t } = useLingui()
  const isListening = useRemote((state) => state.status?.server.state === 'listening')
  const connected = useRemote(
    (state) => state.status?.devices.filter((device) => device.connection !== null).length ?? 0
  )

  if (!isListening) return null

  return (
    <BarButton
      label={t`Phone access on · ${connected} connected`}
      isActive={connected > 0}
      onClick={() => useSettingsDialog.getState().open('devices')}
    >
      <RadioTowerIcon />
    </BarButton>
  )
}
