import { Trans, useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import type { FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import type { FoundPackage } from '@/lib/ipc'
import { FolderOpenIcon } from 'lucide-react'
import { fetchPackage, pickPackage } from '../setup'
import { useBots } from '../store'
import { DialogActions, DialogBody, DialogFrame } from './dialog-frame'

export const ImportBotDialog = ({ onClose }: { onClose: () => void }) => {
  const { t } = useLingui()

  const setDialog = useBots((state) => state.setDialog)

  const [link, setLink] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [isLoading, setIsLoading] = useState(false)

  const load = async (read: () => Promise<FoundPackage | null>) => {
    setError(null)
    setIsLoading(true)
    try {
      const found = await read()
      // Closed while it was loading: the review must not open by itself.
      if (found && useBots.getState().dialog?.kind === 'import') setDialog({ kind: 'review', found, from: 'import' })
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught))
    } finally {
      setIsLoading(false)
    }
  }

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault()
    if (link.trim() !== '' && !isLoading) void load(() => fetchPackage(link.trim()))
  }

  return (
    <DialogFrame
      title={t`Bot from a link or file`}
      description={t`You see everything in it before a bot is made.`}
      onBack={() => setDialog({ kind: 'gallery' })}
      onClose={onClose}
    >
      <form onSubmit={handleSubmit} className='flex min-h-0 flex-1 flex-col'>
        <DialogBody>
          <div className='flex flex-col gap-1.5 py-4'>
            <label htmlFor='bot-link' className='text-[13px] text-fg2'>
              <Trans>Link</Trans>
            </label>
            <Input
              id='bot-link'
              autoFocus
              value={link}
              onChange={(event) => {
                setLink(event.target.value)
                setError(null)
              }}
              placeholder='https://github.com/…/moss.moodbot.json'
              spellCheck={false}
              autoComplete='off'
              aria-invalid={error !== null}
              aria-describedby='bot-link-hint'
              className='h-8 md:text-[13px]'
            />
            <p id='bot-link-hint' className='text-[12px] text-muted-foreground'>
              <Trans>An https link to a .moodbot.json file. Links to a file on GitHub or to a Gist work too.</Trans>
            </p>
            {error === null ? null : (
              <p role='alert' className='text-[12.5px] wrap-anywhere text-bad'>
                {error}
              </p>
            )}
          </div>
          <div className='flex items-center gap-3 border-t border-line pt-4'>
            <Button type='button' variant='secondary' disabled={isLoading} onClick={() => void load(pickPackage)}>
              <FolderOpenIcon data-icon='inline-start' />
              <Trans>Choose a file…</Trans>
            </Button>
          </div>
        </DialogBody>
        <DialogActions>
          <Button type='submit' disabled={isLoading || link.trim() === ''}>
            {isLoading ? <Spinner data-icon='inline-start' /> : null}
            <Trans>Review bot</Trans>
          </Button>
        </DialogActions>
      </form>
    </DialogFrame>
  )
}
