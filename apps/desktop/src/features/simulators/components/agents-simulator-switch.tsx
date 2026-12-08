import { Trans } from '@lingui/react/macro'
import { useEffect, useState } from 'react'
import { Switch } from '@/components/ui/switch'
import { useSettings } from '@/features/settings/store'
import { ipc } from '@/lib/ipc'
import type { SimulatorEngine } from '@/lib/ipc'
import { useSimulators } from '../store'
import { canDriveDevices } from '../utils'

type AgentsSimulatorSwitchProps = { id: string; describedBy: string }

export const AgentsSimulatorSwitch = ({ id, describedBy }: AgentsSimulatorSwitchProps) => {
  const isOn = useSettings((state) => state.agentsUseSimulators)
  const update = useSettings((state) => state.update)
  const tools = useSimulators((state) => state.tools)

  const [engine, setEngine] = useState<SimulatorEngine | null>(null)

  useEffect(() => {
    ipc
      .simulatorEngine()
      .then(setEngine)
      .catch((error: unknown) => console.error('Could not read the simulator engine', error))
  }, [])

  const isAvailable = tools === null || canDriveDevices(tools)
  return (
    <div className='flex items-center gap-3'>
      {!isAvailable ? (
        <span className='text-xs text-muted-foreground'>
          <Trans>Needs Xcode or the Android SDK</Trans>
        </span>
      ) : engine ? (
        <span className='text-xs text-muted-foreground'>
          {engine.installed ? (
            <code className='font-mono tabular-nums'>{`${engine.name} ${engine.version}`}</code>
          ) : (
            <Trans>Downloads on first use</Trans>
          )}
        </span>
      ) : null}
      <Switch
        id={id}
        aria-describedby={describedBy}
        checked={isOn && isAvailable}
        disabled={!isAvailable}
        onCheckedChange={(checked) => update({ agentsUseSimulators: checked })}
      />
    </div>
  )
}
