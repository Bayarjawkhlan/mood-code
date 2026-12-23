import { msg, t } from '@lingui/core/macro'
import { toast } from 'sonner'
import { registerCommands } from '@/features/shortcuts/store'

const MAX_UNDOS = 20
const TOAST_MS = 15_000

type Undo = () => Promise<void>

const undos: Array<Undo> = []

const run = async (undo: Undo) => {
  const at = undos.indexOf(undo)
  if (at === -1) return
  undos.splice(at, 1)
  try {
    await undo()
  } catch (error) {
    // Nothing was put back, so it can be tried again.
    undos.push(undo)
    toast.error(t`Could not undo`, { description: error instanceof Error ? error.message : String(error) })
  }
}

export const offerUndo = (message: string, undo: Undo) => {
  undos.push(undo)
  if (undos.length > MAX_UNDOS) undos.shift()
  toast.success(message, { duration: TOAST_MS, action: { label: t`Undo`, onClick: () => void run(undo) } })
}

registerCommands([
  {
    id: 'git.undoDiscard',
    title: msg`Undo the last discarded change`,
    category: 'Editor',
    defaultKeys: null,
    when: 'always',
    run: () => {
      const last = undos.at(-1)
      if (last) void run(last)
      else toast.info(t`Nothing was discarded since the app started.`)
    }
  }
])
