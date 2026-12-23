import { Trans, useLingui } from '@lingui/react/macro'
import { useRef, useState } from 'react'
import type { SubmitEvent } from 'react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import { inspectLink } from '../utils'

export const PluginLinkDialog = ({ onClose }: { onClose: () => void }) => {
  const { t } = useLingui()
  const [link, setLink] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [isLoading, setLoading] = useState(false)
  const downloadRef = useRef<AbortController>(null)

  const handleSubmit = async (event: SubmitEvent) => {
    event.preventDefault()
    setLoading(true)
    setError(null)
    const download = new AbortController()
    downloadRef.current = download
    const problem = await inspectLink(link, download.signal)
    if (download.signal.aborted) return
    setLoading(false)
    if (problem === null) onClose()
    else setError(problem)
  }

  const handleClose = () => {
    downloadRef.current?.abort()
    onClose()
  }

  return (
    <Dialog open onOpenChange={(isOpen) => (isOpen ? null : handleClose())}>
      <DialogContent className='sm:max-w-lg' onInteractOutside={(event) => (isLoading ? event.preventDefault() : null)}>
        <form onSubmit={(event) => void handleSubmit(event)} className='flex flex-col gap-4'>
          <DialogHeader>
            <DialogTitle>
              <Trans>Add a plugin from a Git link</Trans>
            </DialogTitle>
            <DialogDescription>
              <Trans>Mood Code downloads it and shows what it asks for. Nothing runs until you allow it.</Trans>
            </DialogDescription>
          </DialogHeader>
          <div className='flex flex-col gap-1.5'>
            <Input
              autoFocus
              value={link}
              disabled={isLoading}
              onChange={(event) => setLink(event.target.value)}
              aria-label={t`Git link`}
              aria-invalid={error !== null}
              aria-describedby='plugin-link-help'
              placeholder='owner/repo'
              spellCheck={false}
              autoComplete='off'
              className='font-mono text-[13px]'
            />
            <p id='plugin-link-help' className='text-xs text-muted-foreground'>
              <Trans>
                A GitHub name or an https link. Add #tag or #commit for one version; without it you get the newest.
              </Trans>
            </p>
            {error === null ? null : (
              <p role='alert' className='text-xs break-words text-destructive'>
                {error}
              </p>
            )}
          </div>
          <DialogFooter>
            <Button type='button' size='sm' variant='ghost' onClick={handleClose}>
              <Trans>Cancel</Trans>
            </Button>
            <Button type='submit' size='sm' disabled={isLoading || link.trim() === ''}>
              {isLoading ? <Spinner /> : null}
              {isLoading ? <Trans>Downloading</Trans> : <Trans>Next</Trans>}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
