import type { AutomationDraft } from '@mood-code/protocol'

import type { AutomationForm } from '@/features/automations/draft'
import { useConnection } from '@/stores/connection'

export type Editing = {
  form: AutomationForm
  // What the desktop last sent, to tell what was changed here.
  base: AutomationDraft
  // Null until the automation exists.
  saved: { scheduleId: string; version: string } | null
  // A template's command, which runs on the computer before the agent.
  check: string | null
}

const kept = new Map<string, Editing>()

const keyOf = (what: string) => `${useConnection.getState().settings.activeDesktopId ?? ''} ${what}`

export const keptEditing = (what: string) => kept.get(keyOf(what)) ?? null

// Bound when the sheet opens: by the time it closes another computer can be in use.
export function editingKeeper(what: string) {
  const key = keyOf(what)
  return (editing: Editing | null) => {
    if (editing) kept.set(key, editing)
    else kept.delete(key)
  }
}
