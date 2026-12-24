import { Trans } from '@lingui/react/macro'
import { useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import type { PluginReview } from '@/lib/ipc'
import { approveReview, discardReview, focusDialog } from '../utils'
import { AnyCodeSummary, PluginAccess } from './plugin-access'
import { PluginOrigin } from './plugin-origin'

export const PluginReviewDialog = ({ review, onClose }: { review: PluginReview; onClose: () => void }) => {
  const [isAdding, setAdding] = useState(false)
  const { token, isKnown, manifest, commands, source, newPermissions, newHosts, update } = review
  const { name, version, author, description } = manifest
  const authorName = author?.name ?? ''
  const asksForAccess = manifest.permissions.length > 0 || manifest.network.length > 0 || commands.length > 0
  const [hasSeenAccess, setHasSeenAccess] = useState(!asksForAccess)
  const viewRef = useRef<HTMLDivElement>(null)
  const label = update?.label ?? ''

  const handleCancel = () => {
    discardReview(token)
    onClose()
  }

  const handleAdd = async () => {
    setAdding(true)
    await approveReview(review)
    onClose()
  }

  return (
    <Dialog open onOpenChange={(isOpen) => (isOpen || isAdding ? null : handleCancel())}>
      <DialogContent className='flex max-h-[85vh] flex-col gap-4 sm:max-w-xl' onOpenAutoFocus={focusDialog}>
        <DialogHeader>
          <DialogTitle>
            {update ? (
              <Trans>Update {name}?</Trans>
            ) : isKnown ? (
              <Trans>{name} has changed</Trans>
            ) : (
              <Trans>Add {name}?</Trans>
            )}
          </DialogTitle>
          <DialogDescription>
            {update ? (
              <Trans>The new version is {label}. The one you have keeps running until you allow this one.</Trans>
            ) : isKnown ? (
              <Trans>It asks for something you have not allowed yet. It stays off until you do.</Trans>
            ) : asksForAccess ? (
              <Trans>Add it only if you trust where it comes from.</Trans>
            ) : (
              <Trans>It asks for no access and runs no commands.</Trans>
            )}
          </DialogDescription>
        </DialogHeader>
        <AnyCodeSummary commands={commands} />
        <div ref={viewRef} tabIndex={0} className='flex min-h-0 flex-col gap-4 overflow-y-auto rounded-sm focus-ring'>
          <div className='flex flex-col gap-1 text-[13px]'>
            {description ? <p>{description}</p> : null}
            <p className='text-muted-foreground'>
              <span className='tabular-nums'>{version}</span>
              {author ? (
                <>
                  {' · '}
                  <Trans>by {authorName}</Trans>
                </>
              ) : null}
            </p>
            <PluginOrigin source={source} />
          </div>
          <PluginAccess
            manifest={manifest}
            commands={commands}
            newPermissions={newPermissions}
            newHosts={newHosts}
            changedFiles={update?.changedFiles}
            viewRef={viewRef}
            onAccessSeen={() => setHasSeenAccess(true)}
          />
        </div>
        <DialogFooter className='sm:items-center'>
          {hasSeenAccess ? null : (
            <p id='plugin-review-unread' className='mr-auto text-xs text-muted-foreground'>
              <Trans>Scroll down to see everything it asks for.</Trans>
            </p>
          )}
          <Button size='sm' variant='ghost' disabled={isAdding} onClick={handleCancel}>
            <Trans>Cancel</Trans>
          </Button>
          <Button
            size='sm'
            disabled={isAdding || !hasSeenAccess}
            aria-describedby={hasSeenAccess ? undefined : 'plugin-review-unread'}
            onClick={() => void handleAdd()}
          >
            {update ? (
              <Trans>Update and allow</Trans>
            ) : isKnown ? (
              <Trans>Allow changes</Trans>
            ) : asksForAccess ? (
              <Trans>Add and allow</Trans>
            ) : (
              <Trans>Add plugin</Trans>
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
