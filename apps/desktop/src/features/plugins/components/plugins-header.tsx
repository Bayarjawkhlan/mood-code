import { Plural, Trans, useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { CustomFormatterDialog } from '@/features/formatter/components/custom-formatter-dialog'
import { PageHeader } from '@/features/shell/components/page-header'
import { useUserPlugins } from '@/features/user-plugins/store'
import { addFromFolder } from '@/features/user-plugins/utils'
import { cn } from '@/lib/utils'
import { ChevronDownIcon, PlusIcon, RefreshCwIcon } from 'lucide-react'

type PluginsHeaderProps = { count: number | null; updates: number; isRefreshing: boolean; onRefresh: () => void }

export const PluginsHeader = ({ count, updates, isRefreshing, onRefresh }: PluginsHeaderProps) => {
  const { t } = useLingui()
  const setLinkOpen = useUserPlugins((state) => state.setLinkOpen)
  const setCreating = useUserPlugins((state) => state.setCreating)
  const [isCustomOpen, setCustomOpen] = useState(false)

  return (
    <PageHeader>
      <div className='flex min-w-0 flex-col'>
        <h1 className='text-lg leading-6 font-semibold text-foreground'>
          <Trans>Plugins</Trans>
        </h1>
        <p className='truncate font-mono text-[11.5px] text-muted-foreground'>
          <Trans>A formatter, a language server and a linter for each language</Trans>
          {count !== null ? (
            <>
              {' · '}
              <Plural value={count} one='# plugin' other='# plugins' />
            </>
          ) : null}
        </p>
      </div>
      {updates > 0 ? (
        <Badge variant='secondary' className='tabular-nums'>
          <Plural value={updates} one='# update' other='# updates' />
        </Badge>
      ) : null}
      <div className='flex-1' />
      <Button variant='outline' size='sm' disabled={isRefreshing} onClick={onRefresh} aria-label={t`Refresh`}>
        <RefreshCwIcon data-icon='inline-start' className={cn(isRefreshing && 'animate-spin')} />
        <Trans>Refresh</Trans>
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size='sm'>
            <PlusIcon data-icon='inline-start' />
            <Trans>Add plugin</Trans>
            <ChevronDownIcon data-icon='inline-end' />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align='end'>
          <DropdownMenuItem onSelect={() => void addFromFolder()}>
            <Trans>From a folder…</Trans>
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setLinkOpen(true)}>
            <Trans>From a Git link…</Trans>
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setCreating(true)}>
            <Trans>Create a plugin…</Trans>
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => setCustomOpen(true)}>
            <Trans>Custom formatter…</Trans>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <CustomFormatterDialog editing={null} open={isCustomOpen} onOpenChange={setCustomOpen} />
    </PageHeader>
  )
}
