import type { ModelPick, PromptImage, ProviderView } from '@mood-code/protocol'
import type { ModelChoice } from '@/features/models/types'
import type { CatalogModel, ProviderInstance } from '@/lib/ipc'

export const toModelPick = (choice: ModelChoice): ModelPick => ({
  providerId: choice.instanceId,
  model: choice.model,
  effort: choice.effort
})

export const providerViews = (
  instances: ReadonlyArray<ProviderInstance>,
  modelsOf: (instance: ProviderInstance) => ReadonlyArray<CatalogModel>
): Array<ProviderView> =>
  instances
    .filter((instance) => instance.enabled)
    .map((instance) => ({
      id: instance.id,
      name: instance.displayName,
      agent: instance.kind,
      models: modelsOf(instance).map((model) => ({
        id: model.id,
        name: model.displayName,
        efforts: [...model.efforts],
        defaultEffort: model.defaultEffort
      }))
    }))

// The phone picks only the account, model and effort; access, fast and ultracode stay the desktop's.
export const choiceFromPick = (
  base: ModelChoice,
  pick: ModelPick,
  instances: ReadonlyArray<ProviderInstance>
): ModelChoice | null => {
  if (!instances.some((instance) => instance.id === pick.providerId && instance.enabled)) return null
  if (pick.providerId === base.instanceId && pick.model === base.model) return { ...base, effort: pick.effort }
  return { ...base, instanceId: pick.providerId, model: pick.model, effort: pick.effort, fast: false, ultracode: false }
}

export const validImages = (images: ReadonlyArray<PromptImage>) =>
  images.every((image) => image.mediaType.startsWith('image/') && image.dataBase64.length > 0)
