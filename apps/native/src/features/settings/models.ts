import { useCallback, useEffect, useState } from 'react'

import type { AccountModelView, ServerSettingsView } from '@mood-code/protocol'

import { errorMessage, request } from '@/connection/session'
import { useConnection } from '@/stores/connection'

export function accountOf(settings: ServerSettingsView, providerId: string) {
  return settings.accounts.find((account) => account.id === providerId)
}

type AccountModels = Record<string, AccountModelView[]>

async function modelsOf(providerIds: readonly string[]) {
  const models: AccountModels = {}
  for (const providerId of providerIds)
    models[providerId] = (await request({ type: 'listAccountModels', providerId })).models
  return models
}

export function useAccountModels(providerIds: readonly string[]) {
  const connected = useConnection((state) => state.status.kind === 'connected')
  const [models, setModels] = useState<AccountModels>({})
  const [error, setError] = useState<string | null>(null)
  const wanted = providerIds.join('\n')

  const load = useCallback(
    () =>
      modelsOf(wanted.split('\n').filter(Boolean)).then(
        (loaded) => {
          setModels((known) => ({ ...known, ...loaded }))
          setError(null)
        },
        (failure: unknown) => setError(errorMessage(failure))
      ),
    [wanted]
  )

  useEffect(() => {
    if (connected) void load()
  }, [connected, load])

  const put = (providerId: string, list: AccountModelView[]) => setModels((known) => ({ ...known, [providerId]: list }))
  return { models, error, load, put }
}

export function modelName(models: AccountModels, providerId: string, model: string | null) {
  if (model === null) return null
  return models[providerId]?.find(({ id }) => id === model)?.name ?? model
}

// A hidden model stays in the menu while it is the one in use.
export function choosable(list: readonly AccountModelView[] | undefined, current: string | null) {
  return (list ?? []).filter(({ hidden, id }) => !hidden || id === current)
}
