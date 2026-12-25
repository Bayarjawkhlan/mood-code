import type { CommandOf, Outcome } from '@mood-code/protocol'
import { providerLabel } from '@/features/models/utils'
import { useSimulators } from '@/features/simulators/store'
import { bootDevice, isBusy, isRunning, loadSimulators, stopDevice } from '@/features/simulators/utils'
import { useWorkspace } from '@/features/workspace/store'
import { ipc } from '@/lib/ipc'
import { isLocal } from './desktop'
import { failure, ok } from './lookup'
import { simulatorNotes, simulatorViews } from './simulator-views'

const readDevices = async () => {
  await loadSimulators()
  const { lists } = useSimulators.getState()
  return [lists.ios, lists.android].flatMap((list) => (list.type === 'ready' ? list.devices : []))
}

const listSimulators = async (): Promise<Outcome> => {
  const devices = await readDevices()
  const { tools, lists } = useSimulators.getState()
  const threads = useWorkspace.getState().threads.filter(isLocal)
  const notes = simulatorNotes(tools, lists)
  return ok({
    type: 'listSimulators',
    simulators: simulatorViews(devices, threads, (thread) => providerLabel(thread.agent)),
    ...(notes.length > 0 && { notes })
  })
}

export const handleSimulatorCommand = async (
  command: CommandOf<'listSimulators' | 'openSimulator' | 'shutDownSimulator'>
): Promise<Outcome> => {
  if (command.type === 'listSimulators') return listSimulators()
  // Only a device of the desktop's own list, so an id never reaches a tool as the phone wrote it.
  const device = (await readDevices()).find((candidate) => candidate.id === command.deviceId)
  if (!device) return failure('notFound', 'That simulator is not on this computer.')
  if (isBusy(device)) return failure('invalidState', `${device.name} is busy. Try again in a moment.`)
  // A tool's error can name folders of this computer, so it stays here.
  try {
    if (command.type === 'shutDownSimulator') {
      if (isRunning(device)) await stopDevice(device)
      return ok({ type: 'shutDownSimulator' })
    }
    if (device.state !== 'booted') {
      await bootDevice(device)
      await ipc.simulatorWaitBooted(device.platform, device.id)
      await loadSimulators()
    }
    return ok({ type: 'openSimulator' })
  } catch (error) {
    console.error(`${command.type} failed`, error)
    const what = command.type === 'openSimulator' ? 'start' : 'shut down'
    return failure('internal', `${device.name} did not ${what}. Look at Settings → Simulators on the computer.`)
  }
}
