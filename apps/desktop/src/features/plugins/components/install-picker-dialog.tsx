import { Trans, useLingui } from '@lingui/react/macro'
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Spinner } from '@/components/ui/spinner'
import { useTranslate } from '@/lib/i18n'
import type { PluginInfo, PluginStatus, PluginToolInfo } from '@/lib/ipc'
import { DESCRIPTIONS, NEEDS, ROLE_LABELS } from '../constants'
import { downloadSize, isNeedMissing, needOf, toolsToDownload } from '../filter'
import { usePlugins } from '../store'
import { formatSize, installPlugin, refreshStatuses } from '../utils'
import { NeedNotice } from './need-notice'

const ToolSource = ({ tool, status }: { tool: PluginToolInfo; status: PluginStatus | undefined }) => {
  const found = status?.tools.find((item) => item.id === tool.id)
  const need = needOf(tool, status)
  const version = found?.version ?? ''
  if (found?.found.type === 'bundled') return <Trans>Bundled</Trans>
  if (found?.found.type === 'managed' || found?.found.type === 'system') {
    return version ? <Trans>Found, version {version}</Trans> : <Trans>Found</Trans>
  }
  if (tool.kind === 'download' || tool.kind === 'npm') {
    if (tool.size === null) return <Trans>No build for this Mac</Trans>
    const size = formatSize(tool.size)
    return <Trans>{size} · Download</Trans>
  }
  const language = need ? NEEDS[need.needs].name : ''
  if (tool.kind === 'system') return <Trans>Comes with {language}</Trans>
  return <Trans>Uses your {language} · Command</Trans>
}

type InstallPickerDialogProps = { plugin: PluginInfo; onClose: () => void }

export const InstallPickerDialog = ({ plugin, onClose }: InstallPickerDialogProps) => {
  const { t } = useLingui()
  const translate = useTranslate()
  const status = usePlugins((state) => state.statuses[plugin.id])

  const [chosen, setChosen] = useState(() =>
    plugin.tools.filter((tool) => tool.kind !== 'planned' && tool.size !== null).map((tool) => tool.id)
  )

  useEffect(() => {
    void refreshStatuses([plugin.id])
  }, [plugin.id])

  const handleToggle = (toolId: string, isChecked: boolean) =>
    setChosen((current) => (isChecked ? [...current, toolId] : current.filter((id) => id !== toolId)))

  const handleInstall = () => {
    onClose()
    void installPlugin(plugin, chosen)
  }

  const total = downloadSize(toolsToDownload(plugin, chosen, status))
  const totalSize = formatSize(total)
  const missingNeeds = [
    ...new Set(
      plugin.tools
        .filter((tool) => chosen.includes(tool.id) && isNeedMissing(tool, status))
        .flatMap((tool) => tool.needs ?? [])
    )
  ]
  const { name } = plugin
  const description = DESCRIPTIONS[plugin.id]
  return (
    <Dialog open onOpenChange={(isOpen) => (isOpen ? null : onClose())}>
      <DialogContent className='flex max-h-[85vh] flex-col gap-4 sm:max-w-xl'>
        <DialogHeader>
          <DialogTitle>
            <Trans>Install {name}</Trans>
          </DialogTitle>
          <DialogDescription>
            {description ? translate(description) : null} <Trans>Leave out a tool you already run another way.</Trans>
          </DialogDescription>
        </DialogHeader>
        {status === undefined ? (
          <div className='flex justify-center py-6'>
            <Spinner />
          </div>
        ) : (
          <ul className='flex min-h-0 flex-col divide-y overflow-y-auto rounded-lg border'>
            {plugin.tools.map((tool) => {
              const id = `pick-${plugin.id}-${tool.id}`
              const roles = tool.roles.map((role) => translate(ROLE_LABELS[role])).join(', ')
              return (
                <li key={tool.id} className='flex items-center gap-3 px-3 py-2.5'>
                  <Checkbox
                    id={id}
                    checked={chosen.includes(tool.id)}
                    disabled={tool.size === null}
                    onCheckedChange={(checked) => handleToggle(tool.id, checked === true)}
                  />
                  <label htmlFor={id} className='flex min-w-0 flex-1 flex-col gap-0.5'>
                    <span className='text-xs text-muted-foreground'>{roles}</span>
                    <span className='truncate text-[13px] font-medium'>{tool.name}</span>
                  </label>
                  <span className='shrink-0 text-right text-xs text-muted-foreground tabular-nums'>
                    <ToolSource tool={tool} status={status} />
                  </span>
                </li>
              )
            })}
          </ul>
        )}
        {missingNeeds.map((needs) => (
          <NeedNotice
            key={needs}
            needs={needs}
            pluginId={plugin.id}
            toolNames={plugin.tools
              .filter((tool) => tool.needs === needs && chosen.includes(tool.id))
              .map((tool) => tool.name)
              .join(', ')}
          />
        ))}
        <DialogFooter className='items-center sm:justify-between'>
          <span className='text-xs text-muted-foreground tabular-nums'>
            {total > 0 ? <Trans>Download: {totalSize}</Trans> : <Trans>Nothing to download</Trans>}
          </span>
          <div className='flex gap-2'>
            <Button variant='ghost' onClick={onClose}>
              <Trans>Cancel</Trans>
            </Button>
            <Button disabled={chosen.length === 0 || status === undefined} onClick={handleInstall}>
              {t`Install`}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
