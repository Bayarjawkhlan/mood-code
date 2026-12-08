import { Trans, useLingui } from '@lingui/react/macro'
import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { SettingsCard } from '@/features/settings/components/settings-card'
import type { SettingsRowDef } from '@/features/settings/types'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { useTranslate } from '@/lib/i18n'
import { RefreshCwIcon } from 'lucide-react'
import { PLATFORMS, PLATFORM_INFO } from '../constants'
import { useSimulators } from '../store'
import { isPlatformShown, loadSimulators } from '../utils'
import { DeviceList } from './device-list'
import { AndroidRow, XcodeRow } from './tool-rows'

type GroupProps = { title: ReactNode; description?: ReactNode; action?: ReactNode; children: ReactNode }

const Group = ({ title, description, action, children }: GroupProps) => (
  <div className='flex flex-col gap-3'>
    <div className='flex min-h-7 items-end gap-3 px-4'>
      <div className='flex min-w-0 flex-1 flex-col gap-0.5'>
        <h3 className='text-[13px] font-medium text-foreground'>{title}</h3>
        {description ? <p className='text-xs text-muted-foreground'>{description}</p> : null}
      </div>
      {action}
    </div>
    {children}
  </div>
)

export const SimulatorsSection = ({ rows }: { rows: ReadonlyArray<SettingsRowDef> }) => {
  const { t } = useLingui()
  const translate = useTranslate()
  const tools = useSimulators((state) => state.tools)

  const [isScanning, setIsScanning] = useState(true)

  useEffect(() => {
    void loadSimulators().then(() => setIsScanning(false))
  }, [])

  const handleScan = async () => {
    setIsScanning(true)
    await loadSimulators()
    setIsScanning(false)
  }

  return (
    <div className='flex flex-col gap-8'>
      <Group
        title={<Trans>Tools</Trans>}
        description={
          <Trans>
            A device opens in its own window: Simulator (Device Hub from Xcode 27) for iOS, the emulator’s for Android.
          </Trans>
        }
        action={
          <IconTooltip label={t`Check again`}>
            <Button
              variant='ghost'
              size='icon-sm'
              aria-label={t`Check again`}
              disabled={isScanning}
              onClick={() => void handleScan()}
              className='text-muted-foreground'
            >
              {isScanning ? <Spinner /> : <RefreshCwIcon />}
            </Button>
          </IconTooltip>
        }
      >
        <div className='divide-y rounded-lg border bg-card'>
          <XcodeRow />
          <AndroidRow />
        </div>
      </Group>

      {PLATFORMS.filter((platform) => isPlatformShown(tools, platform)).map((platform) => (
        <Group key={platform} title={translate(PLATFORM_INFO[platform].title)}>
          <div className='divide-y overflow-hidden rounded-lg border bg-card'>
            <DeviceList platform={platform} />
          </div>
        </Group>
      ))}

      <Group title={<Trans>Options</Trans>}>
        <SettingsCard rows={rows} />
      </Group>
    </div>
  )
}
