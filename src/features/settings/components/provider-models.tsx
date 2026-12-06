import {
  ArrowDownIcon,
  ArrowUpIcon,
  EyeIcon,
  EyeOffIcon,
  PlusIcon,
  SearchIcon,
  StarIcon,
  XIcon,
  ZapIcon
} from 'lucide-react'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group'
import { Spinner } from '@/components/ui/spinner'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useProviders } from '@/features/models/store'
import {
  errorMessage,
  isSignedIn,
  modelEntries,
  moveModel,
  toggleFavoritePref,
  toggleHiddenPref
} from '@/features/models/utils'
import type { ModelPrefs, ProviderCapabilities, ProviderInstance, ProviderInstanceStatus } from '@/lib/ipc'
import { cn } from '@/lib/utils'

import { DetailSection } from './detail-section'

type ProviderModelsProps = {
  instance: ProviderInstance
  status: ProviderInstanceStatus | undefined
  capabilities: ProviderCapabilities | null
}

type IconActionProps = { label: string; disabled?: boolean; onClick: () => void; children: React.ReactNode }

const IconAction = ({ label, disabled, onClick, children }: IconActionProps) => (
  <Tooltip>
    <TooltipTrigger asChild>
      <Button
        variant="ghost"
        size="icon-xs"
        aria-label={label}
        disabled={disabled}
        onClick={onClick}
        className="text-muted-foreground hover:text-foreground"
      >
        {children}
      </Button>
    </TooltipTrigger>
    <TooltipContent side="top">{label}</TooltipContent>
  </Tooltip>
)

export const ProviderModels = ({ instance, status, capabilities }: ProviderModelsProps) => {
  const catalog = useProviders((state) => state.catalogs[instance.id])
  const catalogLoad = useProviders((state) => state.catalogLoads[instance.id])
  const loadCatalog = useProviders((state) => state.loadCatalog)
  const setModels = useProviders((state) => state.setModels)

  const [filter, setFilter] = useState('')
  const [customId, setCustomId] = useState('')
  const [customName, setCustomName] = useState('')

  const signedIn = isSignedIn(status)
  useEffect(() => {
    if (signedIn) void loadCatalog(instance.id)
  }, [signedIn, instance.id, loadCatalog])

  const save = (models: ModelPrefs) =>
    setModels(instance.id, models).catch((error: unknown) =>
      toast.error('Could not save the models', { description: errorMessage(error) })
    )

  const handleAddCustom = (event: React.FormEvent) => {
    event.preventDefault()
    const id = customId.trim()
    if (id === '') return
    if (entries.some((entry) => entry.model.id === id)) {
      toast(`${id} is already in the list`)
      return
    }
    void save({ ...prefs, custom: [...prefs.custom, { id, displayName: customName.trim() }] })
    setCustomId('')
    setCustomName('')
  }

  const handleRemoveCustom = (id: string) =>
    void save({
      ...prefs,
      custom: prefs.custom.filter((entry) => entry.id !== id),
      favorites: prefs.favorites.filter((entry) => entry !== id),
      hidden: prefs.hidden.filter((entry) => entry !== id),
      order: prefs.order.filter((entry) => entry !== id)
    })

  const prefs = instance.models
  const entries = modelEntries(prefs, catalog)
  const query = filter.trim().toLowerCase()
  const shown = query
    ? entries.filter(
        (entry) => entry.model.id.toLowerCase().includes(query) || entry.model.displayName.toLowerCase().includes(query)
      )
    : entries
  const showsFast = capabilities?.fast === true

  const renderNotice = () => {
    if (catalog) return null
    if (catalogLoad?.status === 'loading') {
      return (
        <p className="flex items-center gap-2 px-4 py-3 text-xs text-muted-foreground">
          <Spinner className="size-3" />
          Asking the CLI for its models…
        </p>
      )
    }
    if (catalogLoad?.status === 'failed') {
      return <p className="px-4 py-3 text-xs break-words text-muted-foreground">{catalogLoad.message}</p>
    }
    return signedIn ? null : (
      <p className="px-4 py-3 text-xs text-muted-foreground">
        The CLI’s models show once it is installed and signed in. Custom models can be added now.
      </p>
    )
  }

  return (
    <DetailSection
      title="Models"
      action={
        <InputGroup className="h-7 w-48">
          <InputGroupAddon>
            <SearchIcon />
          </InputGroupAddon>
          <InputGroupInput
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
            placeholder="Filter"
            aria-label="Filter models"
            spellCheck={false}
            autoComplete="off"
            className="md:text-[13px]"
          />
        </InputGroup>
      }
    >
      {renderNotice()}
      {shown.length > 0 ? (
        <ul className="flex flex-col py-1">
          {shown.map((entry) => {
            const index = entries.indexOf(entry)
            const { model } = entry
            return (
              <li
                key={model.id}
                className={cn(
                  'group flex h-8 items-center gap-1.5 pr-2 pl-2',
                  entry.isHidden && 'text-muted-foreground'
                )}
              >
                <button
                  type="button"
                  aria-label={
                    entry.isFavorite
                      ? `Remove ${model.displayName} from favorites`
                      : `Add ${model.displayName} to favorites`
                  }
                  aria-pressed={entry.isFavorite}
                  onClick={() => void save(toggleFavoritePref(prefs, model.id))}
                  className={cn(
                    'flex size-6 items-center justify-center rounded text-muted-foreground focus-ring hover:text-foreground',
                    entry.isFavorite && 'text-amber-400 hover:text-amber-300'
                  )}
                >
                  <StarIcon className="size-3.5" fill={entry.isFavorite ? 'currentColor' : 'none'} />
                </button>
                <span className={cn('truncate text-[13px]', entry.isHidden ? 'line-through decoration-muted-foreground/60' : 'text-foreground')}>
                  {model.displayName}
                </span>
                {model.displayName === model.id ? null : (
                  <span className="truncate font-mono text-[11px] text-muted-foreground">{model.id}</span>
                )}
                {showsFast && model.supportsFast ? (
                  <ZapIcon className="size-3 shrink-0 text-muted-foreground" aria-label="Fast mode" />
                ) : null}
                {entry.isCustom ? (
                  <Badge variant="secondary" className="h-4.5 px-1.5 text-[10px] font-normal">
                    Custom
                  </Badge>
                ) : null}
                <span className="ml-auto flex shrink-0 items-center gap-0.5 opacity-60 group-hover:opacity-100 group-focus-within:opacity-100">
                  <IconAction
                    label="Move up"
                    disabled={index === 0}
                    onClick={() => void save(moveModel(prefs, entries, model.id, -1))}
                  >
                    <ArrowUpIcon />
                  </IconAction>
                  <IconAction
                    label="Move down"
                    disabled={index === entries.length - 1}
                    onClick={() => void save(moveModel(prefs, entries, model.id, 1))}
                  >
                    <ArrowDownIcon />
                  </IconAction>
                  <IconAction
                    label={entry.isHidden ? 'Show in the picker' : 'Hide from the picker'}
                    onClick={() => void save(toggleHiddenPref(prefs, model.id))}
                  >
                    {entry.isHidden ? <EyeOffIcon /> : <EyeIcon />}
                  </IconAction>
                  {entry.isCustom ? (
                    <IconAction label="Remove custom model" onClick={() => handleRemoveCustom(model.id)}>
                      <XIcon />
                    </IconAction>
                  ) : null}
                </span>
              </li>
            )
          })}
        </ul>
      ) : query ? (
        <p className="px-4 py-3 text-xs text-muted-foreground">No models match “{filter.trim()}”.</p>
      ) : null}
      <form onSubmit={handleAddCustom} className="flex items-center gap-1.5 px-3 py-2">
        <Input
          value={customId}
          onChange={(event) => setCustomId(event.target.value)}
          placeholder="Model id"
          aria-label="Custom model id"
          spellCheck={false}
          autoComplete="off"
          className="h-8 w-48 font-mono md:text-[13px]"
        />
        <Input
          value={customName}
          onChange={(event) => setCustomName(event.target.value)}
          placeholder="Display name (optional)"
          aria-label="Custom model display name"
          autoComplete="off"
          className="h-8 min-w-0 flex-1 md:text-[13px]"
        />
        <Button type="submit" variant="outline" size="sm" disabled={customId.trim() === ''}>
          <PlusIcon data-icon="inline-start" />
          Add custom model
        </Button>
      </form>
    </DetailSection>
  )
}
