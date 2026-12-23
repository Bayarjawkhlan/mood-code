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
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import type { PluginProblem, UserPlugin } from '@/lib/ipc'
import { openLink } from '../host'
import type { LinkRequest, ProblemList, RunResult } from '../store'
import { removeUserPlugin } from '../utils'

export const ProblemItems = ({ items }: { items: Array<PluginProblem> }) => (
  <ul className='flex flex-col gap-2 text-[13px]'>
    {items.map((item) => (
      <li key={`${item.path}\n${item.message}`} className='flex flex-col gap-0.5'>
        {item.path === '' ? null : (
          <code className='font-mono text-[12px] break-all text-muted-foreground select-text'>{item.path}</code>
        )}
        <span className='break-words select-text'>{item.message}</span>
      </li>
    ))}
  </ul>
)

export const ProblemsDialog = ({ problems, onClose }: { problems: ProblemList; onClose: () => void }) => (
  <Dialog open onOpenChange={(isOpen) => (isOpen ? null : onClose())}>
    <DialogContent className='flex max-h-[80vh] flex-col gap-4 sm:max-w-lg'>
      <DialogHeader>
        <DialogTitle>{problems.title}</DialogTitle>
        <DialogDescription>
          {problems.items.length === 0 ? (
            <Trans>No problems found. It is ready to share.</Trans>
          ) : (
            <Trans>Fix these, then try again.</Trans>
          )}
        </DialogDescription>
      </DialogHeader>
      <div className='min-h-0 overflow-y-auto'>
        <ProblemItems items={problems.items} />
      </div>
      <DialogFooter>
        <Button size='sm' onClick={onClose}>
          <Trans>Close</Trans>
        </Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
)

const Printed = ({ text }: { text: string }) => (
  <pre className='max-h-[50vh] min-h-0 overflow-auto rounded border bg-muted p-3 font-mono text-[12px] whitespace-pre-wrap select-text'>
    {text}
  </pre>
)

export const RunResultDialog = ({ result, onClose }: { result: RunResult; onClose: () => void }) => {
  const { title, code, stdout, stderr } = result
  return (
    <Dialog open onOpenChange={(isOpen) => (isOpen ? null : onClose())}>
      <DialogContent className='flex max-h-[85vh] flex-col gap-4 sm:max-w-2xl'>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            {code === 0 ? (
              <Trans>Finished.</Trans>
            ) : code === null ? (
              <Trans>Stopped by a signal.</Trans>
            ) : (
              <Trans>Finished with exit code {code}.</Trans>
            )}
          </DialogDescription>
        </DialogHeader>
        {stdout.trim() === '' && stderr.trim() === '' ? (
          <p className='text-[13px] text-muted-foreground'>
            <Trans>It printed nothing.</Trans>
          </p>
        ) : null}
        {stdout.trim() === '' ? null : <Printed text={stdout} />}
        {stderr.trim() === '' ? null : <Printed text={stderr} />}
        <DialogFooter>
          <Button size='sm' onClick={onClose}>
            <Trans>Close</Trans>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export const PluginOpenLinkDialog = ({ request, onClose }: { request: LinkRequest; onClose: () => void }) => {
  const { pluginName, host, url } = request
  const start = `https://${host}`
  return (
    <AlertDialog open onOpenChange={(isOpen) => (isOpen ? null : onClose())}>
      <AlertDialogContent className='flex max-h-[90vh] flex-col data-[size=default]:sm:max-w-xl'>
        <AlertDialogHeader>
          <AlertDialogTitle className='break-all'>
            <Trans>Open {host}?</Trans>
          </AlertDialogTitle>
          <AlertDialogDescription>
            <Trans>
              {pluginName} wants to open this link in your browser. The site gets everything that stands in it.
            </Trans>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <p className='min-h-0 overflow-y-auto rounded border px-2.5 py-2 font-mono text-[12px] break-all select-text'>
          <span className='font-medium text-foreground'>{start}</span>
          <span className='text-muted-foreground'>{url.slice(start.length)}</span>
        </p>
        <AlertDialogFooter>
          <AlertDialogCancel>
            <Trans>Cancel</Trans>
          </AlertDialogCancel>
          <AlertDialogAction
            onClick={() => {
              void openLink(url)
              onClose()
            }}
          >
            <Trans>Open</Trans>
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

export const RemoveUserPluginDialog = ({ plugin, onClose }: { plugin: UserPlugin; onClose: () => void }) => {
  const { name } = plugin
  return (
    <AlertDialog open onOpenChange={(isOpen) => (isOpen ? null : onClose())}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            <Trans>Remove {name}?</Trans>
          </AlertDialogTitle>
          <AlertDialogDescription>
            {plugin.source.type === 'folder' ? (
              <Trans>What it stored in Mood Code is deleted. Your folder stays as it is.</Trans>
            ) : (
              <Trans>Mood Code’s copy and what the plugin stored are deleted.</Trans>
            )}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>
            <Trans>Cancel</Trans>
          </AlertDialogCancel>
          <AlertDialogAction
            variant='destructive'
            onClick={() => {
              void removeUserPlugin(plugin)
              onClose()
            }}
          >
            <Trans>Remove</Trans>
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
