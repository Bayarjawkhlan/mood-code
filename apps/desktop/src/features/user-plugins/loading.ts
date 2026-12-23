import { ipc } from '@/lib/ipc'

let queue: Promise<void> = Promise.resolve()

// One after the other in the order they were asked for: a reload ends the old page and starts the new one at once,
// and the end of the old one must not clear the mark of the new one.
export const markTool = (pluginId: string, toolId: string, isLoading: boolean) => {
  queue = queue
    .then(() => ipc.userPluginToolLoading(pluginId, toolId, isLoading))
    .catch((error: unknown) => console.error(`Could not note that ${pluginId}/${toolId} loads`, error))
  return queue
}
