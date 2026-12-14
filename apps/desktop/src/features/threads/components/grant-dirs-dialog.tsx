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
import { FolderIcon } from 'lucide-react'
import { useDirGrants } from '../store'

export const GrantDirsDialog = () => {
  const request = useDirGrants((state) => state.requests[0] ?? null)
  const answer = useDirGrants((state) => state.answer)

  const withheld = request?.withheld.join(', ')

  const handleAnswer = (granted: boolean) => {
    if (request) answer(request, granted)
  }

  return (
    <AlertDialog open={request !== null} onOpenChange={(open) => (open ? null : handleAnswer(false))}>
      <AlertDialogContent className='data-[size=default]:sm:max-w-lg'>
        <AlertDialogHeader>
          <AlertDialogTitle>
            <Trans>Give the agent access outside the project?</Trans>
          </AlertDialogTitle>
          <AlertDialogDescription>
            <Trans>
              The attachments are outside this thread’s folder. Granting lets the agent read and edit these folders for
              the rest of the thread. Without it, the agent gets only the paths.
            </Trans>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <ul className='flex min-w-0 flex-col gap-1 rounded-md border bg-muted/40 px-3 py-2'>
          {request?.dirs.map((dir) => (
            <li key={dir} className='flex min-w-0 items-center gap-2 font-mono text-xs'>
              <FolderIcon className='size-3.5 shrink-0 text-muted-foreground' />
              <span className='truncate' title={dir}>
                {dir}
              </span>
            </li>
          ))}
        </ul>
        {request && request.withheld.length > 0 ? (
          <p className='text-xs text-muted-foreground'>
            <Trans>
              Never granted, attached as paths only: <span className='font-mono'>{withheld}</span>
            </Trans>
          </p>
        ) : null}
        <AlertDialogFooter>
          <AlertDialogCancel onClick={() => handleAnswer(false)}>
            <Trans>Paths only</Trans>
          </AlertDialogCancel>
          <AlertDialogAction onClick={() => handleAnswer(true)}>
            <Trans>Grant access</Trans>
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
