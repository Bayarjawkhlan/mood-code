import { Trans, useLingui } from '@lingui/react/macro'
import { openUrl } from '@tauri-apps/plugin-opener'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Progress } from '@/components/ui/progress'
import { Spinner } from '@/components/ui/spinner'
import { useSettings } from '@/features/settings/store'
import { formatMegabytes } from '@/features/settings/utils'
import { BarButton } from '@/features/shell/components/bar-button'
import { useWorkspace } from '@/features/workspace/store'
import type { UpdateInfo } from '@/lib/ipc'
import { ArrowDownToLineIcon, CircleAlertIcon, ExternalLinkIcon, RotateCwIcon } from 'lucide-react'
import { releaseNotesUrl } from '../constants'
import { pendingUpdate } from '../pending'
import { useUpdates } from '../store'
import type { UpdateStatus } from '../types'
import { downloadUpdate, installUpdate, retryUpdate, skipUpdate } from '../utils'
import { RestartDialog } from './restart-dialog'

const RING_RADIUS = 8
const RING_LENGTH = 2 * Math.PI * RING_RADIUS

const shareOf = (status: UpdateStatus) =>
  status.kind === 'downloading' && status.total ? Math.min(1, status.downloaded / status.total) : null

export const UpdateItem = () => {
  const { t } = useLingui()
  const status = useUpdates((state) => state.status)
  const skippedVersion = useSettings((state) => state.skippedUpdateVersion)
  const runningCount = useWorkspace((state) => state.threads.filter((thread) => thread.turnStartedAt !== null).length)

  const [isOpen, setIsOpen] = useState(false)
  const [isConfirming, setIsConfirming] = useState(false)

  const handleRestart = (update: UpdateInfo) => {
    setIsOpen(false)
    if (runningCount > 0) setIsConfirming(true)
    else void installUpdate(update)
  }

  const handleSkip = (update: UpdateInfo) => {
    setIsOpen(false)
    skipUpdate(update)
  }

  const update = pendingUpdate(status, skippedVersion)
  if (!update) return null

  const { version } = update
  const share = shareOf(status)
  const label =
    status.kind === 'ready'
      ? t`Mood Code ${version} — Restart to update`
      : status.kind === 'available'
        ? t`Download update`
        : status.kind === 'error'
          ? t`Could not update Mood Code`
          : t`Downloading Mood Code ${version}…`
  return (
    <>
      <Popover open={isOpen} onOpenChange={setIsOpen}>
        <PopoverTrigger asChild>
          <BarButton
            label={label}
            side='right'
            isActive={isOpen || status.kind === 'ready'}
            className='relative size-8'
          >
            {status.kind === 'ready' ? (
              <>
                <RotateCwIcon />
                <span aria-hidden className='absolute top-1.5 right-1.5 size-1.5 rounded-full bg-[#61afef]' />
              </>
            ) : status.kind === 'error' ? (
              <CircleAlertIcon className='text-destructive' />
            ) : status.kind === 'available' ? (
              <ArrowDownToLineIcon />
            ) : status.kind === 'installing' ? (
              <Spinner />
            ) : (
              <span className='relative flex size-5 items-center justify-center'>
                <svg viewBox='0 0 20 20' aria-hidden className='absolute inset-0 size-5! -rotate-90'>
                  <circle cx='10' cy='10' r={RING_RADIUS} fill='none' strokeWidth='1.5' className='stroke-border' />
                  <circle
                    cx='10'
                    cy='10'
                    r={RING_RADIUS}
                    fill='none'
                    strokeWidth='1.5'
                    strokeLinecap='round'
                    strokeDasharray={RING_LENGTH}
                    strokeDashoffset={RING_LENGTH * (1 - (share ?? 0.25))}
                    className={share === null ? 'origin-center animate-spin stroke-foreground' : 'stroke-foreground'}
                  />
                </svg>
                <ArrowDownToLineIcon className='size-2.5!' />
              </span>
            )}
          </BarButton>
        </PopoverTrigger>
        <PopoverContent side='right' align='end' className='w-72 gap-3'>
          <UpdateDetails
            status={status}
            update={update}
            onRestart={() => handleRestart(update)}
            onSkip={() => handleSkip(update)}
          />
        </PopoverContent>
      </Popover>
      <RestartDialog
        open={isConfirming}
        runningCount={runningCount}
        onOpenChange={setIsConfirming}
        onRestart={() => void installUpdate(update)}
      />
    </>
  )
}

type UpdateDetailsProps = { status: UpdateStatus; update: UpdateInfo; onRestart: () => void; onSkip: () => void }

const UpdateDetails = ({ status, update, onRestart, onSkip }: UpdateDetailsProps) => {
  const { t } = useLingui()

  const handleWhatsNew = () => {
    openUrl(releaseNotesUrl(update.version)).catch((error: unknown) =>
      console.error('Could not open the browser', error)
    )
  }

  const { version, currentVersion } = update
  const share = shareOf(status)
  const downloaded = status.kind === 'downloading' ? formatMegabytes(status.downloaded) : ''
  const total = status.kind === 'downloading' && status.total ? formatMegabytes(status.total) : ''
  return (
    <div className='flex flex-col gap-3 text-[13px]'>
      <div className='flex flex-col gap-0.5'>
        <span className='font-medium text-foreground'>
          {status.kind === 'ready' ? (
            <Trans>Mood Code {version} is ready</Trans>
          ) : status.kind === 'error' ? (
            <Trans>Could not update to Mood Code {version}</Trans>
          ) : (
            <Trans>Mood Code {version}</Trans>
          )}
        </span>
        <span className='text-xs text-muted-foreground'>
          <Trans>You have {currentVersion}.</Trans>
        </span>
      </div>
      {status.kind === 'downloading' ? (
        <div className='flex flex-col gap-1.5'>
          <Progress value={(share ?? 0) * 100} aria-label={t`Downloading Mood Code ${version}`} />
          <span className='text-xs text-muted-foreground tabular-nums'>
            {total ? t`${downloaded} of ${total}` : downloaded}
          </span>
        </div>
      ) : null}
      {status.kind === 'installing' ? (
        <span className='flex items-center gap-2 text-muted-foreground'>
          <Spinner className='size-3.5' />
          <Trans>Installing Mood Code {version}…</Trans>
        </span>
      ) : null}
      {status.kind === 'error' ? <p className='text-xs break-words text-destructive'>{status.message}</p> : null}
      <button
        type='button'
        onClick={handleWhatsNew}
        className='flex items-center gap-1 self-start text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline'
      >
        <Trans>What’s new</Trans>
        <ExternalLinkIcon className='size-3' />
      </button>
      <div className='flex items-center justify-between gap-2'>
        <Button variant='ghost' size='sm' onClick={onSkip} disabled={status.kind === 'installing'}>
          <Trans>Skip this version</Trans>
        </Button>
        {status.kind === 'ready' ? (
          <Button size='sm' onClick={onRestart}>
            <Trans>Restart now</Trans>
          </Button>
        ) : status.kind === 'available' ? (
          <Button size='sm' onClick={() => void downloadUpdate(update)}>
            <Trans>Download update</Trans>
          </Button>
        ) : status.kind === 'error' ? (
          <Button size='sm' variant='outline' onClick={() => void retryUpdate(status)}>
            <Trans>Try again</Trans>
          </Button>
        ) : null}
      </div>
    </div>
  )
}
