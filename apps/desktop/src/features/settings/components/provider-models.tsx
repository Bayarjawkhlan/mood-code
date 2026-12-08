import { Trans, useLingui } from '@lingui/react/macro'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group'
import { Spinner } from '@/components/ui/spinner'
import { useProviders } from '@/features/models/store'
import {
  errorMessage,
  isSignedIn,
  modelEntries,
  moveModel,
  toggleFavoritePref,
  toggleHiddenPref
} from '@/features/models/utils'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import type { ModelPrefs, ProviderCapabilities, ProviderInstance, ProviderInstanceStatus } from '@/lib/ipc'
import { cn } from '@/lib/utils'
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
import { DetailSection } from './detail-section'

type ProviderModelsProps = {
  instance: ProviderInstance
  status: ProviderInstanceStatus | undefined
  capabilities: ProviderCapabilities | null
}

type IconActionProps = { label: string; disabled?: boolean; onClick: () => void; children: React.ReactNode }

const IconAction = ({ label, disabled, onClick, children }: IconActionProps) => (
  <IconTooltip label={label} side='top'>
    <Button
      variant='ghost'
      size='icon-xs'
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className='text-muted-foreground hover:text-foreground'
    >
      {children}
    </Button>
  </IconTooltip>
)

export const ProviderModels = ({ instance, status, capabilities }: ProviderModelsProps) => {
  const { t } = useLingui()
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
      toast.error(t`Could not save the models`, { description: errorMessage(error) })
    )

  const handleAddCustom = (event: React.FormEvent) => {
    event.preventDefault()
    const id = customId.trim()
    if (id === '') return
    if (entries.some((entry) => entry.model.id === id)) {
      toast(t`${id} is already in the list`)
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
        <p className='flex items-center gap-2 px-4 py-3 text-xs text-muted-foreground'>
          <Spinner className='size-3' />
          <Trans>Asking the CLI for its models…</Trans>
        </p>
      )
    }
    if (catalogLoad?.status === 'failed') {
      return <p className='px-4 py-3 text-xs break-words text-muted-foreground'>{catalogLoad.message}</p>
    }
    return signedIn ? null : (
      <p className='px-4 py-3 text-xs text-muted-foreground'>
        <Trans>The CLI’s models show once it is installed and signed in. Custom models can be added now.</Trans>
      </p>
    )
  }

  return (
    <DetailSection
      title={t`Models`}
      action={
        <InputGroup className='h-7 w-48'>
          <InputGroupAddon>
            <SearchIcon />
          </InputGroupAddon>
          <InputGroupInput
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
            placeholder={t`Filter`}
            aria-label={t`Filter models`}
            spellCheck={false}
            autoComplete='off'
            className='md:text-[13px]'
          />
        </InputGroup>
      }
    >
      {renderNotice()}
      {shown.length > 0 ? (
        <ul className='flex flex-col py-1'>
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
                  type='button'
                  aria-label={
                    entry.isFavorite
                      ? t`Remove ${model.displayName} from favorites`
                      : t`Add ${model.displayName} to favorites`
                  }
                  aria-pressed={entry.isFavorite}
                  onClick={() => void save(toggleFavoritePref(prefs, model.id))}
                  className={cn(
                    'flex size-6 items-center justify-center rounded text-muted-foreground focus-ring hover:text-foreground',
                    entry.isFavorite && 'text-git-modified hover:text-git-modified'
                  )}
                >
                  <StarIcon className='size-3.5' fill={entry.isFavorite ? 'currentColor' : 'none'} />
                </button>
                <span
                  className={cn(
                    'truncate text-[13px]',
                    entry.isHidden ? 'line-through decoration-muted-foreground/60' : 'text-foreground'
                  )}
                >
                  {model.displayName}
                </span>
                {model.displayName === model.id ? null : (
                  <span className='truncate font-mono text-[11px] text-muted-foreground'>{model.id}</span>
                )}
                {showsFast && model.supportsFast ? (
                  <ZapIcon className='size-3 shrink-0 text-muted-foreground' aria-label={t`Fast mode`} />
                ) : null}
                {entry.isCustom ? (
                  <Badge variant='secondary' className='h-4.5 px-1.5 text-[10px] font-normal'>
                    <Trans>Custom</Trans>
                  </Badge>
                ) : null}
                <span className='ml-auto flex shrink-0 items-center gap-0.5 opacity-60 group-focus-within:opacity-100 group-hover:opacity-100'>
                  <IconAction
                    label={t`Move up`}
                    disabled={index === 0}
                    onClick={() => void save(moveModel(prefs, entries, model.id, -1))}
                  >
                    <ArrowUpIcon />
                  </IconAction>
                  <IconAction
                    label={t`Move down`}
                    disabled={index === entries.length - 1}
                    onClick={() => void save(moveModel(prefs, entries, model.id, 1))}
                  >
                    <ArrowDownIcon />
                  </IconAction>
                  <IconAction
                    label={entry.isHidden ? t`Show in the picker` : t`Hide from the picker`}
                    onClick={() => void save(toggleHiddenPref(prefs, model.id))}
                  >
                    {entry.isHidden ? <EyeOffIcon /> : <EyeIcon />}
                  </IconAction>
                  {entry.isCustom ? (
                    <IconAction label={t`Remove custom model`} onClick={() => handleRemoveCustom(model.id)}>
                      <XIcon />
                    </IconAction>
                  ) : null}
                </span>
              </li>
            )
          })}
        </ul>
      ) : query ? (
        <p className='px-4 py-3 text-xs text-muted-foreground'>
          <Trans>No models match “{filter.trim()}”.</Trans>
        </p>
      ) : null}
      <form onSubmit={handleAddCustom} className='flex items-center gap-1.5 px-3 py-2'>
        <Input
          value={customId}
          onChange={(event) => setCustomId(event.target.value)}
          placeholder={t`Model id`}
          aria-label={t`Custom model id`}
          spellCheck={false}
          autoComplete='off'
          className='h-8 w-48 font-mono md:text-[13px]'
        />
        <Input
          value={customName}
          onChange={(event) => setCustomName(event.target.value)}
          placeholder={t`Display name (optional)`}
          aria-label={t`Custom model display name`}
          autoComplete='off'
          className='h-8 min-w-0 flex-1 md:text-[13px]'
        />
        <Button type='submit' variant='outline' size='sm' disabled={customId.trim() === ''}>
          <PlusIcon data-icon='inline-start' />
          <Trans>Add custom model</Trans>
        </Button>
      </form>
    </DetailSection>
  )
}
