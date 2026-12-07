import { msg } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { SettingsIcon } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Spinner } from '@/components/ui/spinner'
import { translate } from '@/lib/i18n'
import type { SimDevice, SimPlatform } from '@/lib/ipc'

import { PLATFORMS } from '../constants'
import { useSimulators } from '../store'
import type { DeviceList } from '../types'
import { deviceKey, groupDevices, isPlatformShown, openDevice, openSimulatorSettings } from '../utils'
import { DeviceLabel } from './device-label'

type PickerGroup = { heading: string; devices: Array<SimDevice>; isRunning: boolean }

const PLATFORM_NAME: Record<SimPlatform, string> = { ios: 'iOS', android: 'Android' }

const pickerGroups = (platforms: ReadonlyArray<SimPlatform>, lists: Record<SimPlatform, DeviceList>) => {
  const running: Array<PickerGroup> = []
  const rest: Array<PickerGroup> = []
  for (const platform of platforms) {
    const list = lists[platform]
    if (list.type !== 'ready') continue
    for (const group of groupDevices(list.devices, platform)) {
      if (group.isRunning) {
        const name = PLATFORM_NAME[platform]
        running.push({ heading: translate(msg`Running · ${name}`), devices: group.devices, isRunning: true })
      } else {
        const heading = group.title === null ? PLATFORM_NAME[platform] : translate(group.title)
        rest.push({ heading, devices: group.devices, isRunning: false })
      }
    }
  }
  return [...running, ...rest]
}

const problemOf = (platform: SimPlatform, list: DeviceList) => {
  if (list.type === 'unavailable') {
    return translate(platform === 'ios' ? msg`Xcode was not found.` : msg`The Android SDK was not found.`)
  }
  return list.type === 'error' ? list.message : null
}

export const SimulatorPicker = () => {
  const { t } = useLingui()
  const isOpen = useSimulators((state) => state.isPickerOpen)
  const setPickerOpen = useSimulators((state) => state.setPickerOpen)
  const tools = useSimulators((state) => state.tools)
  const lists = useSimulators((state) => state.lists)
  const busy = useSimulators((state) => state.busy)

  const handleSelect = (device: SimDevice) => {
    setPickerOpen(false)
    void openDevice(device)
  }

  const platforms = PLATFORMS.filter((platform) => isPlatformShown(tools, platform))
  const isLoading = tools === null || platforms.some((platform) => lists[platform].type === 'loading')
  const groups = pickerGroups(platforms, lists)
  const problems = platforms
    .map((platform) => problemOf(platform, lists[platform]))
    .filter((problem) => problem !== null)
  return (
    <Dialog open={isOpen} onOpenChange={setPickerOpen}>
      <DialogContent showCloseButton={false} className="top-1/3 translate-y-0 gap-0 overflow-hidden p-0 sm:max-w-xl">
        <DialogHeader className="sr-only">
          <DialogTitle>
            <Trans>Open simulator</Trans>
          </DialogTitle>
          <DialogDescription>
            <Trans>Pick a simulator or emulator to boot in its own window</Trans>
          </DialogDescription>
        </DialogHeader>
        <Command>
          <CommandInput placeholder={t`Open a simulator or emulator…`} />
          <CommandList className="max-h-96">
            <CommandEmpty>
              {isLoading ? (
                <span className="flex items-center justify-center gap-2">
                  <Spinner className="size-3.5" />
                  <Trans>Looking for devices…</Trans>
                </span>
              ) : groups.length === 0 ? (
                t`No simulators or emulators found.`
              ) : (
                t`No device matches.`
              )}
            </CommandEmpty>
            {groups.map((group) => (
              <CommandGroup key={group.heading} heading={group.heading}>
                {group.devices.map((device) => {
                  const key = deviceKey(device)
                  return (
                    <CommandItem
                      key={key}
                      value={key}
                      keywords={[device.name, device.runtime ?? '', PLATFORM_NAME[device.platform]]}
                      onSelect={() => handleSelect(device)}
                    >
                      <DeviceLabel
                        device={device}
                        showRuntime={group.isRunning || device.platform === 'android'}
                        className="flex-1"
                      />
                      {busy[key] ? <Spinner className="ml-auto size-3.5" /> : null}
                    </CommandItem>
                  )
                })}
              </CommandGroup>
            ))}
          </CommandList>
        </Command>
        <div className="flex items-center gap-3 border-t px-3 py-2 text-xs text-muted-foreground">
          <span className="min-w-0 flex-1 truncate">
            {problems.length > 0 ? problems.join(' ') : t`Opens in its own window, outside Mood Code.`}
          </span>
          <Button variant="ghost" size="sm" onClick={openSimulatorSettings}>
            <SettingsIcon data-icon="inline-start" />
            <Trans>Simulator settings</Trans>
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
