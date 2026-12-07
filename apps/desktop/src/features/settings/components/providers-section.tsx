import { Trans } from '@lingui/react/macro'
import { useEffect, useState } from 'react'

import { USAGE_REFRESH_MS } from '@/features/models/constants'
import { useProviders } from '@/features/models/store'
import { isSignedIn } from '@/features/models/utils'

import { AddProviderDialog } from './add-provider-dialog'
import { ProviderDetail } from './provider-detail'
import { ProviderList } from './provider-list'

const TICK_MS = 30_000

const refreshAllUsage = () => {
  if (document.visibilityState !== 'visible') return
  const { instances, statuses, refreshUsage } = useProviders.getState()
  for (const instance of instances) {
    if (instance.enabled && isSignedIn(statuses[instance.id])) void refreshUsage(instance.id)
  }
}

export const ProvidersSection = () => {
  const instances = useProviders((state) => state.instances)
  const statuses = useProviders((state) => state.statuses)
  const load = useProviders((state) => state.load)

  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [isAdding, setIsAdding] = useState(false)
  const [now, setNow] = useState(Date.now)

  useEffect(() => {
    load()
      .catch((error: unknown) => console.error('Could not load the providers', error))
      .finally(refreshAllUsage)
    const refreshTimer = window.setInterval(refreshAllUsage, USAGE_REFRESH_MS)
    const tickTimer = window.setInterval(() => setNow(Date.now()), TICK_MS)
    return () => {
      window.clearInterval(refreshTimer)
      window.clearInterval(tickTimer)
    }
  }, [load])

  const selected = instances.find((instance) => instance.id === selectedId) ?? instances[0]
  return (
    <div className="grid min-h-[600px] grid-cols-[248px_minmax(0,1fr)] overflow-hidden rounded-lg border bg-card">
      <ProviderList
        instances={instances}
        statuses={statuses}
        selectedId={selected?.id ?? null}
        onSelect={setSelectedId}
        onAdd={() => setIsAdding(true)}
      />
      {selected ? (
        <ProviderDetail
          key={selected.id}
          instance={selected}
          status={statuses[selected.id]}
          now={now}
          onDeleted={() => setSelectedId(null)}
        />
      ) : (
        <p className="p-6 text-xs text-muted-foreground">
          <Trans>Loading providers…</Trans>
        </p>
      )}
      <AddProviderDialog
        open={isAdding}
        onOpenChange={setIsAdding}
        onCreated={(id) => setSelectedId(id)}
      />
    </div>
  )
}
