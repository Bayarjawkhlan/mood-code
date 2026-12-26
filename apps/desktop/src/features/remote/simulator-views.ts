import { t } from '@lingui/core/macro'
import type { SimulatorNote, SimulatorUser, SimulatorView } from '@mood-code/protocol'
import { adbMissingText, androidMissingText, iosMissingText } from '@/features/simulators/missing'
import { simulatorCall } from '@/features/simulators/tool-call'
import type { DeviceList } from '@/features/simulators/types'
import type { ChatItem, Thread } from '@/features/workspace/types'
import type { SimDevice, SimPlatform, SimulatorTools } from '@/lib/ipc'

// How `label` in simulators/agent.rs names a device in the first line of a tool's answer.
const labelOf = (device: SimDevice) => (device.runtime === null ? device.name : `${device.name} (${device.runtime})`)

const usedThisTurn = (items: ReadonlyArray<ChatItem>) => {
  const used = new Set<string>()
  for (let index = items.length - 1; index >= 0; index--) {
    const item = items[index]
    if (item?.kind === 'user') break
    const device = item?.kind === 'tool' ? simulatorCall(item.name, item.detail, item.output)?.device : null
    if (device) used.add(device)
  }
  return used
}

type Working = Pick<Thread, 'id' | 'items' | 'turnStartedAt'>

export const simulatorViews = <T extends Working>(
  devices: ReadonlyArray<SimDevice>,
  threads: ReadonlyArray<T>,
  agentNameOf: (thread: T) => string
): Array<SimulatorView> => {
  const working = threads
    .filter((thread) => thread.turnStartedAt !== null)
    .map((thread) => ({ thread, used: usedThisTurn(thread.items) }))
  return devices.map((device) => {
    const label = labelOf(device)
    const usedBy = working
      .filter(({ used }) => used.has(label))
      .map(({ thread }): SimulatorUser => ({ threadId: thread.id, name: agentNameOf(thread) }))
    return { ...device, ...(usedBy.length > 0 && { usedBy }) }
  })
}

const platformNote = (platform: SimPlatform, tools: SimulatorTools | null, list: DeviceList): string | null => {
  if (tools === null) return t`The simulator tools could not be checked.`
  if (platform === 'ios' && tools.ios.type !== 'ready') {
    // The detail names folders of this computer.
    return tools.ios.type === 'missing' ? iosMissingText(tools.ios.reason, null) : null
  }
  if (platform === 'android' && tools.android.type === 'missing') return androidMissingText()
  if (list.type === 'error') return t`The devices could not be listed.`
  return platform === 'android' && tools.android.type === 'ready' && !tools.android.adb ? adbMissingText() : null
}

export const simulatorNotes = (
  tools: SimulatorTools | null,
  lists: Readonly<Record<SimPlatform, DeviceList>>
): Array<SimulatorNote> =>
  (['ios', 'android'] as const).flatMap((platform) => {
    const text = platformNote(platform, tools, lists[platform])
    return text === null ? [] : [{ platform, text }]
  })
