import { create } from 'zustand'
import type { Environment, EnvironmentStatus } from '@/lib/ipc'
import type { RemoteProviders } from './types'

type EnvironmentsStore = {
  environments: Array<Environment>
  providers: Record<string, RemoteProviders>
  setEnvironments: (environments: Array<Environment>) => void
  setStatus: (id: string, status: EnvironmentStatus) => void
  setProviders: (id: string, providers: RemoteProviders) => void
}

// Not persisted: environments.json is Rust's, and a remote's threads are read again on every connect.
export const useEnvironments = create<EnvironmentsStore>()((set) => ({
  environments: [],
  providers: {},
  setEnvironments: (environments) => set({ environments }),
  setStatus: (id, status) =>
    set((state) => ({
      environments: state.environments.map((environment) =>
        environment.id === id ? { ...environment, status } : environment
      )
    })),
  setProviders: (id, providers) => set((state) => ({ providers: { ...state.providers, [id]: providers } }))
}))

export const useEnvironment = (id: string | null | undefined) =>
  useEnvironments((state) => (id ? (state.environments.find((environment) => environment.id === id) ?? null) : null))
