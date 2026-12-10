import { Trans, useLingui } from '@lingui/react/macro'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Progress } from '@/components/ui/progress'
import { useSettings } from '@/features/settings/store'
import { useTranslate } from '@/lib/i18n'
import type { PluginInfo, PluginRole } from '@/lib/ipc'
import { CheckIcon, DownloadIcon, EllipsisIcon, RefreshCwIcon } from 'lucide-react'
import { ROLE_LABELS } from '../constants'
import { downloadSize, isComingSoon, outdatedTools, pluginSize } from '../filter'
import { usePlugins } from '../store'
import { downloadKey, formatSize, updatePlugin } from '../utils'
import { PluginLogo } from './plugin-logo'

const ROLE_ORDER: Array<PluginRole> = ['formatter', 'languageServer', 'linter']

export const PluginCard = ({ plugin }: { plugin: PluginInfo }) => {
  const { t } = useLingui()
  const translate = useTranslate()
  const installed = usePlugins((state) => state.installed[plugin.id])
  const status = usePlugins((state) => state.statuses[plugin.id])
  const progress = usePlugins((state) => {
    const active = plugin.tools
      .map((tool) => state.downloads[downloadKey(plugin.id, tool.id)])
      .find((download) => download?.status === 'downloading')
    return active?.status === 'downloading' ? active.progress : undefined
  })
  const iconTheme = useSettings((state) => state.iconTheme)
  const update = useSettings((state) => state.update)
  const openDetail = usePlugins((state) => state.openDetail)
  const openPicker = usePlugins((state) => state.openPicker)
  const openRemove = usePlugins((state) => state.openRemove)

  const isInstalled = installed !== undefined
  const isSoon = isComingSoon(plugin)
  const outdated = outdatedTools(plugin, installed, status)
  const roles = ROLE_ORDER.filter((role) => plugin.tools.some((tool) => tool.roles.includes(role)))
  const includes = roles.map((role) => translate(ROLE_LABELS[role])).join(' · ')
  const size = pluginSize(plugin)
  const { name } = plugin
  const isIconTheme = plugin.category === 'iconTheme'
  const isInUse = isIconTheme && iconTheme === plugin.id
  const updateBytes = downloadSize(outdated)
  const updateSize = formatSize(updateBytes)
  return (
    <li className='relative flex flex-col gap-3 rounded-lg border bg-card p-3 hover:bg-accent/40'>
      <button
        type='button'
        aria-label={t`${name} details`}
        onClick={() => openDetail(plugin.id)}
        className='absolute inset-0 rounded-lg focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none'
      />
      <div className='flex min-w-0 items-start gap-3'>
        <PluginLogo plugin={plugin} isInstalled={isInstalled} />
        <div className='flex min-w-0 flex-1 flex-col gap-0.5'>
          <span className='flex min-w-0 items-center gap-2'>
            <span className='truncate text-[13px] font-medium'>{plugin.name}</span>
            {isSoon ? (
              <Badge variant='outline' className='h-4 px-1.5 text-[11px] text-muted-foreground'>
                <Trans>Coming soon</Trans>
              </Badge>
            ) : null}
          </span>
          <span className='truncate text-xs text-muted-foreground'>
            {isIconTheme ? <Trans>Icon theme</Trans> : includes}
          </span>
        </div>
      </div>
      {progress !== undefined ? (
        <Progress
          value={progress ? (progress.downloaded / Math.max(progress.total, 1)) * 100 : 0}
          aria-label={t`Installing ${name}`}
        />
      ) : null}
      <div className='pointer-events-none relative z-10 flex items-center gap-2 [&>*]:pointer-events-auto'>
        <span className='flex-1 text-xs text-muted-foreground tabular-nums'>{size > 0 ? formatSize(size) : null}</span>
        {outdated.length > 0 ? (
          <Button size='xs' variant='secondary' onClick={() => void updatePlugin(plugin)}>
            <RefreshCwIcon data-icon='inline-start' />
            {updateBytes > 0 ? <Trans>Update ({updateSize})</Trans> : <Trans>Update…</Trans>}
          </Button>
        ) : null}
        {isIconTheme && isInstalled ? (
          <Button
            size='xs'
            variant={isInUse ? 'ghost' : 'secondary'}
            disabled={isInUse}
            onClick={() => update({ iconTheme: plugin.id })}
          >
            {isInUse ? <Trans>In use</Trans> : <Trans>Use</Trans>}
          </Button>
        ) : null}
        {isInstalled ? (
          <>
            <span className='flex items-center gap-1 text-xs text-muted-foreground'>
              <CheckIcon className='size-3.5' />
              <Trans>Installed</Trans>
            </span>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size='icon-xs' variant='ghost' aria-label={t`More for ${name}`}>
                  <EllipsisIcon />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align='end'>
                <DropdownMenuItem onSelect={() => openDetail(plugin.id)}>
                  <Trans>Details</Trans>
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem variant='destructive' onSelect={() => openRemove(plugin.id)}>
                  <Trans>Remove…</Trans>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        ) : (
          <Button size='xs' disabled={isSoon} onClick={() => openPicker(plugin.id)}>
            <DownloadIcon data-icon='inline-start' />
            <Trans>Install</Trans>
          </Button>
        )}
      </div>
    </li>
  )
}
