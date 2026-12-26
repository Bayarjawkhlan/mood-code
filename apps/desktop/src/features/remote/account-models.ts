import type { AccountModelChange, AccountModelView, CommandOf, Outcome } from '@mood-code/protocol'
import { useProviders } from '@/features/models/store'
import type { ModelEntry } from '@/features/models/types'
import { modelEntries, moveModel, toggleFavoritePref, toggleHiddenPref } from '@/features/models/utils'
import type { ModelPrefs, ProviderInstance } from '@/lib/ipc'
import { loadCatalogs } from './choice'
import { failure, ok } from './lookup'

const toModelView = ({ model, isFavorite, isHidden, isCustom }: ModelEntry): AccountModelView => ({
  id: model.id,
  name: model.displayName,
  favorite: isFavorite,
  hidden: isHidden,
  custom: isCustom
})

export const changedPrefs = (
  prefs: ModelPrefs,
  entries: ReadonlyArray<ModelEntry>,
  { model, isFavorite, isHidden }: ModelEntry,
  change: AccountModelChange
): ModelPrefs => {
  switch (change.type) {
    case 'favorite':
      return change.favorite === isFavorite ? prefs : toggleFavoritePref(prefs, model.id)
    case 'hidden':
      return change.hidden === isHidden ? prefs : toggleHiddenPref(prefs, model.id)
    case 'moveUp':
      return moveModel(prefs, entries, model.id, -1)
    case 'moveDown':
      return moveModel(prefs, entries, model.id, 1)
  }
}

const accountOf = (providerId: string) =>
  useProviders.getState().instances.find((instance) => instance.id === providerId)

export const entriesOf = (instance: ProviderInstance) =>
  modelEntries(instance.models, useProviders.getState().catalogs[instance.id])

export const handleAccountModelCommand = async (
  command: CommandOf<'listAccountModels' | 'setAccountModel'>
): Promise<Outcome> => {
  const { providerId } = command
  await loadCatalogs([providerId])
  const instance = accountOf(providerId)
  if (!instance) return failure('notFound', 'That account is not on this computer.')
  const entries = entriesOf(instance)
  if (command.type === 'listAccountModels') {
    if (entries.length === 0) return failure('invalidState', 'That account’s models are not known. Is it signed in?')
    return ok({ type: 'listAccountModels', models: entries.map(toModelView) })
  }
  const entry = entries.find((candidate) => candidate.model.id === command.model)
  if (!entry) return failure('notFound', 'That model is not in the account’s list.')
  const next = changedPrefs(instance.models, entries, entry, command.change)
  if (next !== instance.models) await useProviders.getState().setModels(providerId, next)
  return ok({ type: 'setAccountModel', models: entriesOf(accountOf(providerId) ?? instance).map(toModelView) })
}
