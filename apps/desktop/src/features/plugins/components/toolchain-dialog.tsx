import { Trans } from '@lingui/react/macro'
import { useNavigate } from '@tanstack/react-router'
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
import { runToolchain } from '../utils'

type ToolchainDialogProps = { plugin: PluginInfo; toolIds: Array<string>; onClose: () => void }

export const ToolchainDialog = ({ plugin, toolIds, onClose }: ToolchainDialogProps) => {
  const navigate = useNavigate()

  const handleRun = () => {
    onClose()
    runToolchain(plugin, toolIds, navigate)
  }

  const tools = plugin.tools.filter((tool) => toolIds.includes(tool.id))
  const { name } = plugin
  return (
    <AlertDialog open onOpenChange={(isOpen) => (isOpen ? null : onClose())}>
      <AlertDialogContent className='data-[size=default]:sm:max-w-lg'>
        <AlertDialogHeader>
          <AlertDialogTitle>
            <Trans>Run the {name} install commands?</Trans>
          </AlertDialogTitle>
          <AlertDialogDescription>
            <Trans>
              These tools install with your own toolchain. Mood Code runs these commands in a new terminal tab in your
              home folder, then checks which tools arrived.
            </Trans>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <ul className='flex flex-col gap-2'>
          {tools.map((tool) => (
            <li key={tool.id} className='flex flex-col gap-1'>
              <span className='text-xs text-muted-foreground'>{tool.name}</span>
              {tool.commands.map((command) => (
                <code
                  key={command}
                  className='rounded-md border bg-muted/40 px-2.5 py-1.5 font-mono text-xs break-all select-text'
                >
                  {command}
                </code>
              ))}
            </li>
          ))}
        </ul>
        <AlertDialogFooter>
          <AlertDialogCancel>
            <Trans>Not now</Trans>
          </AlertDialogCancel>
          <AlertDialogAction onClick={handleRun}>
            <Trans>Run</Trans>
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
