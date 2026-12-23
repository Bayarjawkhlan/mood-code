import { Plural, Trans, useLingui } from '@lingui/react/macro'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Switch } from '@/components/ui/switch'
import { revealInFinder } from '@/features/files/utils'
import { useTranslate } from '@/lib/i18n'
import type { UserPlugin } from '@/lib/ipc'
import { EllipsisIcon } from 'lucide-react'
import { CONTRIBUTION_LABELS } from '../labels'
import { problemLine } from '../problem-line'
import { useUserPlugins } from '../store'
import { checkForUpdate, checkPlugin, reloadPlugin, reviewChanges, setPluginEnabled, updateUserPlugin } from '../utils'
import { ToolIcon } from './tool-icon'

export const UserPluginCard = ({ plugin }: { plugin: UserPlugin }) => {
  const { t } = useLingui()
  const translate = useTranslate()
  const openDetail = useUserPlugins((state) => state.openDetail)
  const openRemove = useUserPlugins((state) => state.openRemove)

  const { name, manifest, source, health, problems } = plugin
  const isActive = plugin.enabled && health === 'ready'
  const kinds = CONTRIBUTION_LABELS.filter(({ key }) => (manifest?.contributes[key].length ?? 0) > 0)
  const description = manifest?.description ?? ''
  const moreProblems = problems.length - 1
  return (
    <li className='relative flex items-center gap-4 border-b border-line px-7 py-3 hover:bg-raise'>
      <button
        type='button'
        aria-label={t`${name} details`}
        onClick={() => openDetail(plugin.id)}
        className='absolute inset-0 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset'
      />
      <div className='flex min-w-0 flex-1 items-center gap-3.5'>
        {/* A plugin that is off or held back serves no files, its icon included. */}
        <span className='flex size-9 shrink-0 items-center justify-center rounded-sm border border-line bg-panel text-fg2'>
          <ToolIcon
            pluginId={plugin.id}
            icon={isActive ? (manifest?.icon ?? null) : null}
            revision={plugin.revision}
            className='size-4.5'
          />
        </span>
        <div className='flex min-w-0 flex-1 flex-col gap-0.5'>
          <span className='flex min-w-0 items-center gap-2'>
            <span className='truncate text-[14px] font-medium text-foreground'>{name}</span>
            <Badge variant='outline' className='h-4 px-1.5 text-[11px] text-muted-foreground'>
              {source.type === 'folder' ? <Trans>Folder</Trans> : source.label}
            </Badge>
          </span>
          {health === 'broken' ? (
            <span className='flex min-w-0 text-[12.5px] text-destructive'>
              <span className='truncate'>{problemLine(problems)}</span>
              {moreProblems > 0 ? (
                <span className='shrink-0 whitespace-pre'>
                  {' · '}
                  <Plural value={moreProblems} one='# more problem' other='# more problems' />
                </span>
              ) : null}
            </span>
          ) : health === 'review' ? (
            <span className='truncate text-[12.5px] text-warn'>
              <Trans>It asks for something new, so it is held back.</Trans>
            </span>
          ) : (
            <span className='truncate text-[12.5px] text-muted-foreground'>
              {description === '' ? kinds.map(({ label }) => translate(label)).join(' · ') : description}
            </span>
          )}
        </div>
      </div>
      <div className='pointer-events-none relative z-10 flex shrink-0 items-center gap-2 [&>*]:pointer-events-auto'>
        {health === 'review' ? (
          <Button size='xs' onClick={() => void reviewChanges(plugin)}>
            <Trans>Review changes</Trans>
          </Button>
        ) : null}
        <Switch
          aria-label={t`${name} is on`}
          checked={plugin.enabled}
          onCheckedChange={(isOn) => void setPluginEnabled(plugin, isOn)}
        />
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size='icon-xs' variant='ghost' aria-label={t`More for ${name}`}>
              <EllipsisIcon />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align='end' className='w-52'>
            <DropdownMenuItem onSelect={() => openDetail(plugin.id)}>
              <Trans>Details</Trans>
            </DropdownMenuItem>
            {source.type === 'folder' ? (
              <>
                <DropdownMenuItem onSelect={() => void reloadPlugin(plugin)}>
                  <Trans>Reload</Trans>
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => void checkPlugin(plugin)}>
                  <Trans>Check plugin</Trans>
                </DropdownMenuItem>
              </>
            ) : (
              <>
                <DropdownMenuItem onSelect={() => void checkForUpdate(plugin)}>
                  <Trans>Check for updates</Trans>
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => void updateUserPlugin(plugin)}>
                  <Trans>Update</Trans>
                </DropdownMenuItem>
              </>
            )}
            <DropdownMenuItem onSelect={() => revealInFinder(plugin.dir)}>
              <Trans>Show in Finder</Trans>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant='destructive' onSelect={() => openRemove(plugin.id)}>
              <Trans>Remove…</Trans>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </li>
  )
}
