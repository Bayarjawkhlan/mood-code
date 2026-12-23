import { StateEffect } from '@codemirror/state'
import type { Extension } from '@codemirror/state'
import { ViewPlugin } from '@codemirror/view'
import type { ViewUpdate } from '@codemirror/view'
import { useSettings } from '@/features/settings/store'
import type { SettingsField } from '@/features/settings/types'

const FIELDS: ReadonlyArray<SettingsField> = ['editorIndentGuides', 'editorBracketColors', 'editorWhitespace']

const settingChanged = StateEffect.define<null>()

export const hasNewSetting = (update: ViewUpdate) =>
  update.transactions.some((transaction) => transaction.effects.some((effect) => effect.is(settingChanged)))

export const watchSettings: Extension = ViewPlugin.define((view) => ({
  destroy: useSettings.subscribe((state, previous) => {
    if (FIELDS.some((field) => state[field] !== previous[field])) view.dispatch({ effects: settingChanged.of(null) })
  })
}))
