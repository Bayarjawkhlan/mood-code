import { SettingsIcon } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Spinner } from '@/components/ui/spinner'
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
      if (group.title === 'Running') running.push({ heading: `Running · ${PLATFORM_NAME[platform]}`, devices: group.devices, isRunning: true })
      else rest.push({ heading: group.title ?? PLATFORM_NAME[platform], devices: group.devices, isRunning: false })
    }
  }
  return [...running, ...rest]
}

const problemOf = (platform: SimPlatform, list: DeviceList) => {
  if (list.type === 'unavailable') return platform === 'ios' ? 'Xcode was not found.' : 'The Android SDK was not found.'
  return list.type === 'error' ? list.message : null
}

export const SimulatorPicker = () => {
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
          <DialogTitle>Open simulator</DialogTitle>
          <DialogDescription>Pick a simulator or emulator to boot in its own window</DialogDescription>
        </DialogHeader>
        <Command>
          <CommandInput placeholder="Open a simulator or emulator…" />
          <CommandList className="max-h-96">
            <CommandEmpty>
              {isLoading ? (
                <span className="flex items-center justify-center gap-2">
                  <Spinner className="size-3.5" />
                  Looking for devices…
                </span>
              ) : groups.length === 0 ? (
                'No simulators or emulators found.'
              ) : (
                'No device matches.'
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
            {problems.length > 0 ? problems.join(' ') : 'Opens in its own window, outside Mood Code.'}
          </span>
          <Button variant="ghost" size="sm" onClick={openSimulatorSettings}>
            <SettingsIcon data-icon="inline-start" />
            Simulator settings
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
