import { Trans, useLingui } from '@lingui/react/macro'
import { openUrl } from '@tauri-apps/plugin-opener'
import { useNavigate } from '@tanstack/react-router'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import type { PluginNeeds } from '@/lib/ipc'
import { ExternalLinkIcon, TriangleAlertIcon } from 'lucide-react'
import { NEEDS } from '../constants'
import { usePlugins } from '../store'
import { runCommand } from '../utils'
import { CommandRow } from './command-row'

type NeedNoticeProps = { needs: PluginNeeds; pluginId: string; toolNames: string }

export const NeedNotice = ({ needs, pluginId, toolNames }: NeedNoticeProps) => {
  const navigate = useNavigate()
  const { t } = useLingui()
  const openPicker = usePlugins((state) => state.openPicker)
  const openDetail = usePlugins((state) => state.openDetail)

  const handleOpenPage = () =>
    void openUrl(info.url).catch((error: unknown) =>
      toast.error(t`Could not open the page`, { description: String(error) })
    )

  const handleRun = (command: string) => {
    openPicker(null)
    openDetail(null)
    runCommand(t`Install ${name}`, command, navigate, pluginId)
  }

  const info = NEEDS[needs]
  const { name } = info
  return (
    <div className='flex flex-col gap-1.5 rounded-md border border-dashed px-3 py-2 text-xs'>
      <p className='flex items-center gap-1.5 text-foreground'>
        <TriangleAlertIcon className='size-3.5 shrink-0 text-(--code-warning)' />
        <Trans>
          Needs {name} for {toolNames}. Install it, then check again.
        </Trans>
      </p>
      {info.command ? <CommandRow command={info.command} onRun={() => handleRun(info.command ?? '')} /> : null}
      <Button variant='link' size='xs' className='self-start px-0' onClick={handleOpenPage}>
        <ExternalLinkIcon data-icon='inline-start' />
        <Trans>{name} download page</Trans>
      </Button>
    </div>
  )
}
