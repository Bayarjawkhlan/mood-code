import { Trans } from '@lingui/react/macro'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle
} from '@/components/ui/alert-dialog'
import type { PluginInfo } from '@/lib/ipc'
import { usePlugins } from '../store'
import { downloadKey, removePlugin } from '../utils'
import { CommandRow } from './command-row'

const folderOf = (path: string) => path.slice(0, path.lastIndexOf('/')) || path

type RemovePluginDialogProps = { plugin: PluginInfo; onClose: () => void }

export const RemovePluginDialog = ({ plugin, onClose }: RemovePluginDialogProps) => {
  const status = usePlugins((state) => state.statuses[plugin.id])
  const isDownloading = usePlugins((state) =>
    plugin.tools.some((tool) => state.downloads[downloadKey(plugin.id, tool.id)]?.status === 'downloading')
  )

  const staying = plugin.tools.flatMap((tool) => {
    const found = status?.tools.find((item) => item.id === tool.id)?.found
    return found?.type === 'system' ? [{ tool, folder: folderOf(found.path) }] : []
  })
  const { name } = plugin
  return (
    <AlertDialog open onOpenChange={(isOpen) => (isOpen ? null : onClose())}>
      <AlertDialogContent className='data-[size=default]:sm:max-w-lg'>
        <AlertDialogHeader>
          <AlertDialogTitle>
            <Trans>Remove the {name} plugin?</Trans>
          </AlertDialogTitle>
          <AlertDialogDescription>
            {isDownloading ? (
              <Trans>A download for this plugin is still running. Wait for it to finish, then remove the plugin.</Trans>
            ) : (
              <Trans>Mood Code deletes its own copies of this plugin’s tools and stops using the plugin.</Trans>
            )}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {staying.length > 0 && !isDownloading ? (
          <div className='flex flex-col gap-2'>
            <p className='text-xs text-muted-foreground'>
              <Trans>These are yours and stay on this Mac:</Trans>
            </p>
            <ul className='flex flex-col gap-2'>
              {staying.map(({ tool, folder }) => {
                const toolName = tool.name
                return (
                  <li key={tool.id} className='flex flex-col gap-1'>
                    <span className='text-xs'>
                      <Trans>
                        {toolName} in <span className='font-mono select-text'>{folder}</span> stays
                      </Trans>
                    </span>
                    {tool.uninstall ? <CommandRow command={tool.uninstall} /> : null}
                  </li>
                )
              })}
            </ul>
          </div>
        ) : null}
        <AlertDialogFooter>
          <AlertDialogCancel>
            <Trans>Cancel</Trans>
          </AlertDialogCancel>
          <AlertDialogAction variant='destructive' disabled={isDownloading} onClick={() => void removePlugin(plugin)}>
            <Trans>Remove</Trans>
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
