import { Plural, Trans, useLingui } from '@lingui/react/macro'
import { useState } from 'react'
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
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { useWorkspace } from '@/features/workspace/store'
import { liveChildren } from '../lifecycle'
import { useParentRemoval } from '../store'
import type { ParentRemoval } from '../store'
import { removeParent } from '../utils'

export const ParentRemovalDialog = () => {
  const request = useParentRemoval((state) => state.request)
  const close = useParentRemoval((state) => state.close)

  return (
    <AlertDialog
      open={request !== null}
      onOpenChange={(isOpen) => {
        if (!isOpen) close()
      }}
    >
      {request ? <RemovalContent key={request.threadId} request={request} /> : null}
    </AlertDialog>
  )
}

const RemovalContent = ({ request }: { request: ParentRemoval }) => {
  const { t } = useLingui()

  const title = useWorkspace((state) => state.threads.find((thread) => thread.id === request.threadId)?.title ?? '')
  const count = useWorkspace((state) => liveChildren(state.threads, request.threadId).length)
  const [choice, setChoice] = useState<'stop' | 'keep'>('stop')

  const isDelete = request.verb === 'delete'
  return (
    <AlertDialogContent>
      <AlertDialogHeader>
        <AlertDialogTitle>
          {isDelete ? <Trans>Delete this thread?</Trans> : <Trans>Archive this thread?</Trans>}
        </AlertDialogTitle>
        <AlertDialogDescription>
          <Plural
            value={count}
            one={`“${title}” has # sub-thread that is working or waiting.`}
            other={`“${title}” has # sub-threads that are working or waiting.`}
          />{' '}
          {isDelete ? (
            <Trans>The thread is removed from Mood Code, and this cannot be undone.</Trans>
          ) : (
            <Trans>You can bring the thread back from the archive.</Trans>
          )}
        </AlertDialogDescription>
      </AlertDialogHeader>
      <RadioGroup
        value={choice}
        onValueChange={(value) => setChoice(value === 'keep' ? 'keep' : 'stop')}
        aria-label={t`What happens to its sub-threads`}
        className='gap-3'
      >
        <label className='flex items-start gap-2.5 text-[13px]'>
          <RadioGroupItem value='stop' className='mt-0.5' />
          <span className='flex flex-col'>
            <Trans>Stop them</Trans>
            <span className='text-xs text-muted-foreground'>
              <Trans>Their chats and files stay as they are.</Trans>
            </span>
          </span>
        </label>
        <label className='flex items-start gap-2.5 text-[13px]'>
          <RadioGroupItem value='keep' className='mt-0.5' />
          <span className='flex flex-col'>
            <Trans>Keep them as threads of their own</Trans>
            <span className='text-xs text-muted-foreground'>
              <Trans>Running ones go on. Waiting ones keep their prompt in the queue until you send it.</Trans>
            </span>
          </span>
        </label>
      </RadioGroup>
      <AlertDialogFooter>
        <AlertDialogCancel>
          <Trans>Cancel</Trans>
        </AlertDialogCancel>
        <AlertDialogAction
          variant={isDelete ? 'destructive' : 'default'}
          onClick={() => removeParent(request, choice === 'keep')}
        >
          {isDelete ? <Trans>Delete</Trans> : <Trans>Archive</Trans>}
        </AlertDialogAction>
      </AlertDialogFooter>
    </AlertDialogContent>
  )
}
