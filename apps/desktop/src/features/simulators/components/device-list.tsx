import { Trans } from '@lingui/react/macro'
import { ChevronRightIcon, DownloadIcon } from 'lucide-react'
import type { ReactNode } from 'react'

import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Spinner } from '@/components/ui/spinner'
import { useTranslate } from '@/lib/i18n'
import type { SimPlatform } from '@/lib/ipc'

import { useSimulators } from '../store'
import type { RuntimeGroup } from '../types'
import { groupDevices, installIosRuntime } from '../utils'
import { DeviceRow } from './device-row'

const Note = ({ children }: { children: ReactNode }) => (
  <div className="flex min-h-11 items-center gap-3 px-4 py-3 text-xs leading-5 text-pretty text-muted-foreground">
    {children}
  </div>
)

const EmptyNote = ({ platform }: { platform: SimPlatform }) =>
  platform === 'ios' ? (
    <Note>
      <span className="flex-1">
        <Trans>
          No simulators yet. Add an iOS runtime in Xcode → Settings → Components, or get the latest one here.
        </Trans>
      </span>
      <Button variant="outline" size="sm" onClick={installIosRuntime}>
        <DownloadIcon data-icon="inline-start" />
        <Trans>Get iOS runtime</Trans>
      </Button>
    </Note>
  ) : (
    <Note>
      <Trans>No virtual devices yet. Create one in Android Studio → Device Manager.</Trans>
    </Note>
  )

const Group = ({ group, platform }: { group: RuntimeGroup; platform: SimPlatform }) => {
  const translate = useTranslate()
  const showRuntime = platform === 'android' || group.isRunning
  const rows = group.devices.map((device) => (
    <DeviceRow key={device.id} device={device} showRuntime={showRuntime} />
  ))
  if (group.title === null) return <>{rows}</>
  return (
    <Collapsible defaultOpen={group.isOpen} className="group/runtime">
      <CollapsibleTrigger className="flex w-full items-center gap-2 px-4 py-2 text-left text-xs font-medium text-muted-foreground hover:text-foreground">
        <ChevronRightIcon className="size-3.5 transition-transform group-data-[state=open]/runtime:rotate-90" />
        {translate(group.title)}
        <span className="font-normal tabular-nums">{group.devices.length}</span>
      </CollapsibleTrigger>
      <CollapsibleContent className="divide-y border-t">{rows}</CollapsibleContent>
    </Collapsible>
  )
}

export const DeviceList = ({ platform }: { platform: SimPlatform }) => {
  const list = useSimulators((state) => state.lists[platform])

  switch (list.type) {
    case 'loading':
      return (
        <Note>
          <Spinner className="size-3.5" />
          <Trans>Looking for devices…</Trans>
        </Note>
      )
    case 'unavailable':
      return (
        <Note>
          {platform === 'ios' ? <Trans>Needs Xcode, above.</Trans> : <Trans>Needs the Android SDK, above.</Trans>}
        </Note>
      )
    case 'error':
      return <Note>{list.message}</Note>
    case 'ready':
      if (list.devices.length === 0) return <EmptyNote platform={platform} />
      return (
        <>
          {groupDevices(list.devices, platform).map((group) => (
            <Group key={group.key} group={group} platform={platform} />
          ))}
        </>
      )
  }
}
