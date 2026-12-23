import { Trans, useLingui } from '@lingui/react/macro'
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Progress } from '@/components/ui/progress'
import { Spinner } from '@/components/ui/spinner'
import { Switch } from '@/components/ui/switch'
import { FORMATTER_CATALOG, FORMATTER_TOOLS } from '@/features/formatter/constants'
import { setFormatterEnabled } from '@/features/formatter/utils'
import { useSettings } from '@/features/settings/store'
import { useWorkspace } from '@/features/workspace/store'
import { useActiveLocation } from '@/features/workspace/utils'
import { useTranslate } from '@/lib/i18n'
import { ipc } from '@/lib/ipc'
import type { PluginInfo, PluginStatus, PluginToolInfo, ProjectFormatterInfo } from '@/lib/ipc'
import { RefreshCwIcon, RotateCcwIcon, Trash2Icon } from 'lucide-react'
import { DESCRIPTIONS, ROLE_LABELS } from '../constants'
import { downloadSize, isComingSoon, isNeedMissing, isOutdated, outdatedTools, toolState } from '../filter'
import { usePlugins } from '../store'
import type { ToolState } from '../types'
import { addTool, downloadKey, formatSize, installTool, refreshStatuses, removeTool, updatePlugin } from '../utils'
import { NeedNotice } from './need-notice'
import { PluginLogo } from './plugin-logo'
import { RunningServers } from './running-servers'

const formatterOf = (plugin: PluginInfo, tool: PluginToolInfo) =>
  FORMATTER_TOOLS.find((id) => FORMATTER_CATALOG[id].plugin === plugin.id && FORMATTER_CATALOG[id].tool === tool.id) ??
  null

const StateLabel = ({ state, hasUpdate }: { state: ToolState; hasUpdate: boolean }) => {
  switch (state) {
    case 'bundled':
      return <Trans>Bundled with Mood Code</Trans>
    case 'installed':
      return hasUpdate ? <Trans>Installed, update available</Trans> : <Trans>Installed</Trans>
    case 'found':
      return hasUpdate ? <Trans>Found on this Mac, update available</Trans> : <Trans>Found on this Mac</Trans>
    case 'missing':
      return <Trans>Missing</Trans>
    case 'leftOut':
      return <Trans>Left out</Trans>
    case 'planned':
      return <Trans>Coming soon</Trans>
  }
}

type ToolRowProps = { plugin: PluginInfo; tool: PluginToolInfo; status: PluginStatus | undefined }

const ToolRow = ({ plugin, tool, status }: ToolRowProps) => {
  const { t } = useLingui()
  const translate = useTranslate()
  const installed = usePlugins((state) => state.installed[plugin.id])
  const download = usePlugins((state) => state.downloads[downloadKey(plugin.id, tool.id)])
  const openToolchain = usePlugins((state) => state.openToolchain)
  const disabledFormatters = useSettings((state) => state.disabledFormatters)

  const toolStatus = status?.tools.find((item) => item.id === tool.id)
  const state = toolState(tool, installed, toolStatus)
  const found = toolStatus?.found
  const isToolOutdated = isOutdated(found)
  const isInstalled = installed !== undefined
  const formatter = formatterOf(plugin, tool)
  const roles = tool.roles.map((role) => translate(ROLE_LABELS[role])).join(', ')
  const version = toolStatus?.version ?? null
  const { name } = tool
  const progress = download?.status === 'downloading' ? download.progress : undefined
  const isBusy = download?.status === 'downloading'
  const canFetch = tool.kind === 'download' || tool.kind === 'npm'
  return (
    <li className='flex flex-col gap-2 px-3 py-2.5'>
      <div className='flex items-center gap-3'>
        <div className='flex min-w-0 flex-1 flex-col gap-0.5'>
          <span className='text-xs text-muted-foreground'>{roles}</span>
          <span className='flex min-w-0 items-baseline gap-2'>
            <span className='truncate text-[13px] font-medium'>{tool.name}</span>
            {version ? <span className='text-xs text-muted-foreground tabular-nums'>{version}</span> : null}
          </span>
          <span className='text-xs text-muted-foreground'>
            <StateLabel state={state} hasUpdate={isToolOutdated} />
          </span>
          {found?.type === 'managed' ? (
            <span className='truncate text-xs text-muted-foreground' title={found.path}>
              <Trans>Mood Code’s copy</Trans>
            </span>
          ) : found?.type === 'system' ? (
            <span className='truncate font-mono text-xs text-muted-foreground select-text' title={found.path}>
              {found.path}
            </span>
          ) : null}
        </div>
        {formatter && isInstalled && state !== 'leftOut' && state !== 'missing' ? (
          <Switch
            aria-label={t`Format with ${name}`}
            checked={!disabledFormatters.includes(formatter)}
            onCheckedChange={(checked) => setFormatterEnabled(formatter, checked)}
          />
        ) : null}
        {isInstalled && !isComingSoon(plugin) ? (
          isBusy ? (
            <Spinner className='size-4' />
          ) : state === 'leftOut' ? (
            <Button size='xs' variant='secondary' onClick={() => void addTool(plugin, tool.id)}>
              <Trans>Add</Trans>
            </Button>
          ) : state === 'missing' && canFetch && tool.size !== null ? (
            <Button size='xs' variant='secondary' onClick={() => void installTool(plugin, tool.id)}>
              <Trans>Download</Trans>
            </Button>
          ) : state === 'missing' && tool.kind === 'toolchain' && !isNeedMissing(tool, status) ? (
            <Button
              size='xs'
              variant='secondary'
              onClick={() => openToolchain({ pluginId: plugin.id, toolIds: [tool.id] })}
            >
              <Trans>Install…</Trans>
            </Button>
          ) : state !== 'planned' && state !== 'bundled' ? (
            <Button size='xs' variant='ghost' onClick={() => void removeTool(plugin, tool.id)}>
              <Trans>Remove</Trans>
            </Button>
          ) : null
        ) : null}
      </div>
      {progress !== undefined ? (
        <Progress
          value={progress ? (progress.downloaded / Math.max(progress.total, 1)) * 100 : 0}
          aria-label={t`Installing ${name}`}
        />
      ) : null}
      {download?.status === 'failed' ? <p className='text-xs text-destructive'>{download.message}</p> : null}
    </li>
  )
}

const ProjectFormatterRow = () => {
  const { t } = useLingui()
  const location = useActiveLocation()
  const useProject = useSettings((state) => state.useProjectFormatter)
  const update = useSettings((state) => state.update)

  const [found, setFound] = useState<Array<ProjectFormatterInfo> | null>(null)

  const project = location?.environmentId === undefined ? (location?.project ?? null) : null
  const root = project?.path ?? null
  useEffect(() => {
    if (root === null) return
    let isCurrent = true
    ipc
      .formatterProject(root)
      .then((result) => {
        if (isCurrent) setFound(result)
      })
      .catch((error: unknown) => console.error('Could not look for the project’s formatter', error))
    return () => {
      isCurrent = false
    }
  }, [root])

  const projectName = project?.name ?? ''
  const foundNames = (found ?? []).map((item) => item.name).join(t` and `)
  const description =
    project === null || found === null
      ? t`A project’s own Prettier, Biome or Oxfmt in node_modules wins over the plugin’s formatter.`
      : found.length > 0
        ? t`${projectName} has its own ${foundNames}, used for the files it formats.`
        : t`${projectName} has no formatter of its own installed, so the plugin’s formatter is used.`
  return (
    <div className='flex items-center gap-4 rounded-lg border px-3 py-2.5'>
      <div className='flex min-w-0 flex-1 flex-col gap-0.5'>
        <label htmlFor='use-project-formatter' className='text-[13px] font-medium'>
          <Trans>Use the project’s own formatter</Trans>
        </label>
        <p className='text-xs text-muted-foreground'>{description}</p>
      </div>
      <Switch
        id='use-project-formatter'
        checked={useProject}
        onCheckedChange={(checked) => update({ useProjectFormatter: checked })}
      />
    </div>
  )
}

const DeclinedList = ({ pluginId }: { pluginId: string }) => {
  const { t } = useLingui()
  const declined = usePlugins((state) => state.declined)
  const resetDeclined = usePlugins((state) => state.resetDeclined)
  const projects = useWorkspace((state) => state.projects)

  const projectIds = Object.keys(declined).filter((projectId) => declined[projectId]?.includes(pluginId))
  if (projectIds.length === 0) return null
  return (
    <div className='flex flex-col gap-1.5'>
      <h3 className='text-xs font-medium text-muted-foreground'>
        <Trans>Not now in these projects</Trans>
      </h3>
      <ul className='divide-y rounded-lg border'>
        {projectIds.map((projectId) => (
          <li key={projectId} className='flex items-center gap-3 px-3 py-1.5'>
            <span className='min-w-0 flex-1 truncate text-[13px]'>
              {projects.find((project) => project.id === projectId)?.name ?? t`Removed project`}
            </span>
            <Button size='xs' variant='ghost' onClick={() => resetDeclined(projectId, pluginId)}>
              <RotateCcwIcon data-icon='inline-start' />
              <Trans>Reset</Trans>
            </Button>
          </li>
        ))}
      </ul>
    </div>
  )
}

type PluginDetailDialogProps = { plugin: PluginInfo; onClose: () => void }

export const PluginDetailDialog = ({ plugin, onClose }: PluginDetailDialogProps) => {
  const translate = useTranslate()
  const installed = usePlugins((state) => state.installed[plugin.id])
  const status = usePlugins((state) => state.statuses[plugin.id])
  const openPicker = usePlugins((state) => state.openPicker)
  const openRemove = usePlugins((state) => state.openRemove)
  const iconTheme = useSettings((state) => state.iconTheme)
  const update = useSettings((state) => state.update)

  useEffect(() => {
    if (!isComingSoon(plugin)) void refreshStatuses([plugin.id])
  }, [plugin])

  const handleInstall = () => {
    onClose()
    openPicker(plugin.id)
  }

  const handleRemove = () => {
    onClose()
    openRemove(plugin.id)
  }

  const isInstalled = installed !== undefined
  const isSoon = isComingSoon(plugin)
  const outdated = outdatedTools(plugin, installed, status)
  const updateBytes = downloadSize(outdated)
  const updateSize = formatSize(updateBytes)
  const description = DESCRIPTIONS[plugin.id]
  const missingNeeds = [
    ...new Set(
      plugin.tools
        .filter((tool) => installed?.tools.includes(tool.id) && isNeedMissing(tool, status))
        .flatMap((tool) => tool.needs ?? [])
    )
  ]
  const isIconTheme = plugin.category === 'iconTheme'
  const hasServer = isInstalled && plugin.tools.some((tool) => tool.roles.includes('languageServer'))
  return (
    <Dialog open onOpenChange={(isOpen) => (isOpen ? null : onClose())}>
      <DialogContent
        className='flex max-h-[85vh] flex-col gap-4 sm:max-w-xl'
        onOpenAutoFocus={(event) => event.preventDefault()}
      >
        <DialogHeader className='flex-row items-center gap-3'>
          <PluginLogo plugin={plugin} isInstalled={isInstalled} />
          <div className='flex min-w-0 flex-col gap-1'>
            <DialogTitle>{plugin.name}</DialogTitle>
            <DialogDescription>{description ? translate(description) : null}</DialogDescription>
          </div>
        </DialogHeader>
        <div className='flex min-h-0 flex-col gap-4 overflow-y-auto'>
          {status === undefined && !isSoon ? (
            <div className='flex justify-center py-6'>
              <Spinner />
            </div>
          ) : (
            <ul className='flex flex-col divide-y rounded-lg border'>
              {plugin.tools.map((tool) => (
                <ToolRow key={tool.id} plugin={plugin} tool={tool} status={status} />
              ))}
            </ul>
          )}
          {missingNeeds.map((needs) => (
            <NeedNotice
              key={needs}
              needs={needs}
              pluginId={plugin.id}
              toolNames={plugin.tools
                .filter((tool) => tool.needs === needs && installed?.tools.includes(tool.id))
                .map((tool) => tool.name)
                .join(', ')}
            />
          ))}
          {plugin.id === 'typescript' ? <ProjectFormatterRow /> : null}
          {hasServer ? <RunningServers plugin={plugin} /> : null}
          <DeclinedList pluginId={plugin.id} />
        </div>
        <DialogFooter className='sm:justify-between'>
          <div className='flex gap-2'>
            {outdated.length > 0 ? (
              <Button size='sm' variant='secondary' onClick={() => void updatePlugin(plugin)}>
                <RefreshCwIcon data-icon='inline-start' />
                {updateBytes > 0 ? <Trans>Update ({updateSize})</Trans> : <Trans>Update…</Trans>}
              </Button>
            ) : null}
            {isIconTheme && isInstalled ? (
              <Button
                size='sm'
                variant='secondary'
                disabled={iconTheme === plugin.id}
                onClick={() => update({ iconTheme: plugin.id })}
              >
                {iconTheme === plugin.id ? <Trans>In use</Trans> : <Trans>Use</Trans>}
              </Button>
            ) : null}
          </div>
          {isInstalled ? (
            <Button size='sm' variant='ghost' className='text-destructive' onClick={handleRemove}>
              <Trash2Icon data-icon='inline-start' />
              <Trans>Remove…</Trans>
            </Button>
          ) : (
            <Button size='sm' disabled={isSoon} onClick={handleInstall}>
              {isSoon ? <Trans>Coming soon</Trans> : <Trans>Install…</Trans>}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
