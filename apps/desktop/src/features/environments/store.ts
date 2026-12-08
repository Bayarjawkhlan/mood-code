import { create } from 'zustand'
import type { Project } from '@/features/workspace/types'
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

type AddProjectStore = {
  // Set while the Add project dialog asks where the project lives; it resolves with the added project or null.
  resolve: ((project: Project | null) => void) | null
  ask: () => Promise<Project | null>
  finish: (project: Project | null) => void
}

export const useAddProject = create<AddProjectStore>()((set, get) => ({
  resolve: null,
  ask: () =>
    new Promise((resolve) => {
      get().resolve?.(null)
      set({ resolve })
    }),
  finish: (project) => {
    get().resolve?.(project)
    set({ resolve: null })
  }
}))
