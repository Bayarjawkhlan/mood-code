import { Trans } from '@lingui/react/macro'
import { useState } from 'react'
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
import { approveReview, discardReview } from '../utils'
import { PluginAccess } from './plugin-access'
import { PluginOrigin } from './plugin-origin'

export const PluginReviewDialog = ({ review, onClose }: { review: PluginReview; onClose: () => void }) => {
  const [isAdding, setAdding] = useState(false)
  const { token, isKnown, manifest, commands, source, newPermissions, newHosts } = review
  const { name, version, author, description } = manifest
  const authorName = author?.name ?? ''
  const asksForAccess = manifest.permissions.length > 0 || manifest.network.length > 0 || commands.length > 0

  const handleCancel = () => {
    discardReview(token)
    onClose()
  }

  const handleAdd = async () => {
    setAdding(true)
    await approveReview(token, name, isKnown)
    onClose()
  }

  return (
    <Dialog open onOpenChange={(isOpen) => (isOpen || isAdding ? null : handleCancel())}>
      <DialogContent
        className='flex max-h-[85vh] flex-col gap-4 sm:max-w-xl'
        onOpenAutoFocus={(event) => event.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle>{isKnown ? <Trans>{name} has changed</Trans> : <Trans>Add {name}?</Trans>}</DialogTitle>
          <DialogDescription>
            {isKnown ? (
              <Trans>It asks for something you have not allowed yet. It stays off until you do.</Trans>
            ) : asksForAccess ? (
              <Trans>Add it only if you trust where it comes from.</Trans>
            ) : (
              <Trans>It asks for no access and runs no commands.</Trans>
            )}
          </DialogDescription>
        </DialogHeader>
        <div className='flex min-h-0 flex-col gap-4 overflow-y-auto'>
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
          <PluginAccess manifest={manifest} commands={commands} newPermissions={newPermissions} newHosts={newHosts} />
        </div>
        <DialogFooter>
          <Button size='sm' variant='ghost' disabled={isAdding} onClick={handleCancel}>
            <Trans>Cancel</Trans>
          </Button>
          <Button size='sm' disabled={isAdding} onClick={() => void handleAdd()}>
            {isKnown ? (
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
