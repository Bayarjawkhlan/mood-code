import { msg, t } from '@lingui/core/macro'
import { toast } from 'sonner'
import { registerCommands } from '@/features/shortcuts/store'

const MAX_UNDOS = 20
const TOAST_MS = 15_000

// Answers whether everything is back. If not, it stays and can be tried again.
type Undo = () => Promise<boolean>

type Entry = { undo: Undo; isRefused: boolean; isRunning: boolean }

const entries: Array<Entry> = []

const run = async (entry: Entry) => {
  if (entry.isRunning || !entries.includes(entry)) return
  entry.isRunning = true
  try {
    entry.isRefused = !(await entry.undo())
    if (!entry.isRefused) entries.splice(entries.indexOf(entry), 1)
  } catch (error) {
    entry.isRefused = true
    toast.error(t`Could not undo`, { description: error instanceof Error ? error.message : String(error) })
  } finally {
    entry.isRunning = false
  }
}

export const offerUndo = (message: string, undo: Undo) => {
  const entry = { undo, isRefused: false, isRunning: false }
  entries.push(entry)
  if (entries.length > MAX_UNDOS) entries.shift()
  toast.success(message, {
    description: t`Undo works until this window closes.`,
    duration: TOAST_MS,
    action: { label: t`Undo`, onClick: () => void run(entry) }
  })
}

// One that was refused lets the ones before it through first.
export const undoLast = async () => {
  const last = entries.findLast(({ isRefused }) => !isRefused) ?? entries.at(-1)
  if (last) await run(last)
  else toast.info(t`There is no discarded change to undo in this window.`)
}

const copy = async (text: string) => {
  try {
    await navigator.clipboard.writeText(text)
    toast.success(t`Old text copied`)
  } catch (error) {
    toast.error(t`Could not copy: ${String(error)}`)
  }
}

// Says that nothing was put back. The person still gets the text, to put it back by hand.
export const sayRefused = (message: string, text: string | null) => {
  toast.info(message, {
    duration: TOAST_MS,
    ...(text !== null && {
      action: {
        label: t`Copy the old text`,
        onClick: () => void copy(text)
      }
    })
  })
}

registerCommands([
  {
    id: 'git.undoDiscard',
    title: msg`Undo the last discarded change`,
    category: 'Editor',
    defaultKeys: null,
    when: 'always',
    run: () => void undoLast()
  }
])
