import { Plural, Trans, useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { CustomFormatterDialog } from '@/features/formatter/components/custom-formatter-dialog'
import { PageHeader } from '@/features/shell/components/page-header'
import { IconButton } from '@/features/shortcuts/components/icon-button'
import { cn } from '@/lib/utils'
import { ChevronDownIcon, PlusIcon, RefreshCwIcon } from 'lucide-react'

type PluginsHeaderProps = { count: number | null; updates: number; isRefreshing: boolean; onRefresh: () => void }

export const PluginsHeader = ({ count, updates, isRefreshing, onRefresh }: PluginsHeaderProps) => {
  const { t } = useLingui()
  const [isCustomOpen, setCustomOpen] = useState(false)

  return (
    <PageHeader>
      <h1 className='text-sm font-medium'>
        <Trans>Plugins</Trans>
      </h1>
      {count !== null ? <span className='text-sm text-muted-foreground tabular-nums'>{count}</span> : null}
      {updates > 0 ? (
        <Badge variant='secondary' className='tabular-nums'>
          <Plural value={updates} one='# update' other='# updates' />
        </Badge>
      ) : null}
      <div className='flex-1' />
      <IconButton label={t`Refresh`} disabled={isRefreshing} onClick={onRefresh}>
        <RefreshCwIcon className={cn(isRefreshing && 'animate-spin')} />
      </IconButton>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size='sm'>
            <PlusIcon data-icon='inline-start' />
            <Trans>Add plugin</Trans>
            <ChevronDownIcon data-icon='inline-end' />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align='end'>
          <DropdownMenuItem onSelect={() => setCustomOpen(true)}>
            <Trans>Custom formatter…</Trans>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <CustomFormatterDialog editing={null} open={isCustomOpen} onOpenChange={setCustomOpen} />
    </PageHeader>
  )
}
