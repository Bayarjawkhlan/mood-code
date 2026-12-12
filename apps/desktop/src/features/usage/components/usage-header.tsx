import { Trans, useLingui } from '@lingui/react/macro'
import { Segmented } from '@/components/segmented'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { providerLabel } from '@/features/models/utils'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { AgentLogo } from '@/features/threads/components/agent-logo'
import type { AgentKind, UsageRange } from '@/lib/ipc'
import { cn } from '@/lib/utils'
import { ChevronDownIcon, RotateCwIcon } from 'lucide-react'
import { MODES, RANGES } from '../constants'
import type { UsageMode } from '../types'

const ALL = 'all'

type UsageHeaderProps = {
  provider: AgentKind | null
  providers: ReadonlyArray<AgentKind>
  range: UsageRange
  mode: UsageMode
  isRefreshing: boolean
  canRefresh: boolean
  onProvider: (provider: AgentKind | null) => void
  onRange: (range: UsageRange) => void
  onMode: (mode: UsageMode) => void
  onRefresh: () => void
}

export const UsageHeader = ({
  provider,
  providers,
  range,
  mode,
  isRefreshing,
  canRefresh,
  onProvider,
  onRange,
  onMode,
  onRefresh
}: UsageHeaderProps) => {
  const { t } = useLingui()

  const isLimits = mode === 'limits'
  return (
    <header className='flex shrink-0 flex-wrap items-center gap-3 border-b px-8 py-3.5'>
      <h1 className='text-lg font-semibold text-foreground'>
        <Trans>Usage</Trans>
      </h1>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant='outline' size='sm' disabled={isLimits} className='gap-1.5'>
            {provider ? <AgentLogo agent={provider} className='size-3.5' /> : null}
            {provider ? providerLabel(provider) : t`All providers`}
            <ChevronDownIcon className='size-3.5 text-muted-foreground' />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align='start' className='min-w-48'>
          <DropdownMenuRadioGroup
            value={provider ?? ALL}
            onValueChange={(value) => onProvider(providers.find((kind) => kind === value) ?? null)}
          >
            <DropdownMenuRadioItem value={ALL}>
              <Trans>All providers</Trans>
            </DropdownMenuRadioItem>
            {providers.length > 0 ? <DropdownMenuSeparator /> : null}
            {providers.map((kind) => (
              <DropdownMenuRadioItem key={kind} value={kind}>
                <AgentLogo agent={kind} className='size-3.5' />
                {providerLabel(kind)}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      <div className='ml-auto flex flex-wrap items-center gap-2'>
        {isLimits ? null : <Segmented label={t`Range`} value={range} options={RANGES} onChange={onRange} />}
        <Segmented label={t`Show`} value={mode} options={MODES} onChange={onMode} />
        <IconTooltip label={t`Read the logs again`}>
          <Button
            variant='outline'
            size='icon-sm'
            aria-label={t`Read the logs again`}
            disabled={!canRefresh || isRefreshing}
            onClick={onRefresh}
          >
            <RotateCwIcon className={cn(isRefreshing && 'animate-spin')} />
          </Button>
        </IconTooltip>
      </div>
    </header>
  )
}
