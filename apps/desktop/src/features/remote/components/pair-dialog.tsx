import { Trans, useLingui } from '@lingui/react/macro'
import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Spinner } from '@/components/ui/spinner'
import type { RemoteDeviceKind, RemotePairStart } from '@/lib/ipc'
import { CheckCircle2Icon, CopyIcon } from 'lucide-react'
import { ALLOWED_WAIT_MS } from '../constants'
import { useRemote } from '../store'
import {
  answerPairing,
  cancelPairing,
  copyPairCode,
  copyPairLink,
  countdown,
  splitFingerprint,
  startPairing
} from '../utils'

type PairDialogProps = { kind: RemoteDeviceKind; open: boolean; onOpenChange: (open: boolean) => void }

export const PairDialog = ({ kind, open, onOpenChange }: PairDialogProps) => {
  const { t } = useLingui()
  const request = useRemote((state) => state.status?.pairing.request ?? null)
  const paired = useRemote((state) => state.status?.pairing.paired ?? null)

  const [code, setCode] = useState<RemotePairStart | null>(null)
  const [round, setRound] = useState(0)
  const [now, setNow] = useState(Date.now)
  const [allowedAt, setAllowedAt] = useState<number | null>(null)
  const [shownRound, setShownRound] = useState<number | null>(open ? round : null)
  const isOpen = useRef(open)
  const isMounted = useRef(false)
  const hadRequest = useRef(false)

  const openRound = open ? round : null
  if (openRound !== shownRound) {
    setShownRound(openRound)
    if (openRound !== null) {
      setCode(null)
      setAllowedAt(null)
    }
  }

  useEffect(() => {
    isMounted.current = true
    return () => {
      isMounted.current = false
    }
  }, [])

  useEffect(() => {
    isOpen.current = open
  }, [open])

  useEffect(() => {
    if (!open) return
    let isCurrent = true
    void startPairing(kind).then((next) => {
      if (isCurrent) setCode(next)
    })
    return () => {
      isCurrent = false
      // A new round or a StrictMode remount issues again at once; only a close or an unmount cancels the token.
      window.setTimeout(() => {
        if (!isOpen.current || !isMounted.current) void cancelPairing()
      }, 0)
    }
  }, [open, round, kind])

  useEffect(() => {
    if (!open) return
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [open])

  // A new code when this one expires, or when the phone that used it gave up or was turned away.
  useEffect(() => {
    if (!open || paired || request) {
      hadRequest.current = request !== null
      return
    }
    const expired = code !== null && now >= code.expiresAt
    const abandoned = hadRequest.current && allowedAt === null
    const unanswered = allowedAt !== null && now - allowedAt > ALLOWED_WAIT_MS
    hadRequest.current = false
    if (expired || abandoned || unanswered) setRound((value) => value + 1)
  }, [open, paired, request, code, now, allowedAt])

  const handleAnswer = (allow: boolean) => {
    if (!request) return
    if (allow) setAllowedAt(Date.now())
    void answerPairing(request.requestId, allow)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className='sm:max-w-sm'>
        {paired ? (
          <>
            <DialogHeader>
              <DialogTitle>
                <Trans>Paired with {paired.name}</Trans>
              </DialogTitle>
              <DialogDescription>
                {kind === 'desktop' ? (
                  <Trans>It can now list and drive your projects and threads.</Trans>
                ) : (
                  <Trans>It can now see and drive your threads, terminals and files.</Trans>
                )}
              </DialogDescription>
            </DialogHeader>
            <div className='flex justify-center py-6'>
              <CheckCircle2Icon aria-hidden className='size-12 text-git-added' />
            </div>
            <DialogFooter>
              <Button onClick={() => onOpenChange(false)}>
                <Trans>Done</Trans>
              </Button>
            </DialogFooter>
          </>
        ) : request ? (
          <>
            <DialogHeader>
              <DialogTitle>
                {request.kind === 'desktop' ? (
                  <Trans>{request.deviceName} wants to use this computer as an environment</Trans>
                ) : (
                  <Trans>{request.deviceName} wants to control Mood Code</Trans>
                )}
              </DialogTitle>
              <DialogDescription>
                {request.kind === 'desktop' ? (
                  <Trans>
                    Allow only if the other computer shows this code for its own key. It waits up to a minute.
                  </Trans>
                ) : (
                  <Trans>Allow only if the phone in your hand shows this code. The phone waits up to a minute.</Trans>
                )}
              </DialogDescription>
            </DialogHeader>
            {request.kind === 'desktop' ? (
              <p className='text-[13px] text-foreground'>
                <Trans>
                  Allowing it gives {request.deviceName} full access to this computer: it can open terminals here, and
                  read, change and delete files in your home folder.
                </Trans>
              </p>
            ) : null}
            <div className='flex flex-col items-center gap-1 py-4'>
              <span className='font-mono text-2xl tracking-[0.2em] text-foreground'>
                {splitFingerprint(request.fingerprint)}
              </span>
              <span className='text-xs text-muted-foreground'>{request.platform}</span>
            </div>
            <DialogFooter>
              <Button variant='outline' onClick={() => handleAnswer(false)}>
                <Trans>Deny</Trans>
              </Button>
              <Button onClick={() => handleAnswer(true)}>
                <Trans>Allow</Trans>
              </Button>
            </DialogFooter>
          </>
        ) : kind === 'desktop' ? (
          <>
            <DialogHeader>
              <DialogTitle>
                <Trans>Pair a desktop</Trans>
              </DialogTitle>
              <DialogDescription>
                <Trans>
                  On the other Mac, open Settings → Environments → Add environment and enter this computer’s address and
                  code, or paste the link.
                </Trans>
              </DialogDescription>
            </DialogHeader>
            <div className='flex flex-col items-center gap-2 py-4'>
              {code?.code && allowedAt === null ? (
                <button
                  type='button'
                  onClick={() => code.code && void copyPairCode(code.code)}
                  className='rounded-md px-2 font-mono text-2xl tracking-[0.12em] text-foreground hover:bg-accent'
                >
                  {code.code}
                </button>
              ) : (
                <Spinner className='my-2 text-muted-foreground' />
              )}
              <span className='text-xs text-muted-foreground tabular-nums'>
                {allowedAt !== null
                  ? t`Finishing on the other computer…`
                  : code
                    ? t`Single use. Expires in ${countdown(code.expiresAt - now)}`
                    : t`Creating a code…`}
              </span>
              {code ? (
                <span className='text-xs text-muted-foreground'>
                  <Trans>
                    This computer’s key:{' '}
                    <span className='font-mono text-foreground'>{splitFingerprint(code.fingerprint)}</span>
                  </Trans>
                </span>
              ) : null}
            </div>
            <DialogFooter>
              <Button variant='outline' disabled={!code} onClick={() => code && void copyPairLink(code.link)}>
                <CopyIcon />
                <Trans>Copy link</Trans>
              </Button>
            </DialogFooter>
          </>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>
                <Trans>Pair a phone</Trans>
              </DialogTitle>
              <DialogDescription>
                <Trans>
                  Scan this code with the Mood Code app. The phone has to reach this computer on one of its addresses.
                </Trans>
              </DialogDescription>
            </DialogHeader>
            <div className='flex flex-col items-center gap-3 py-2'>
              <div className='flex size-56 items-center justify-center rounded-lg bg-white p-2'>
                {code && allowedAt === null ? (
                  <img
                    src={`data:image/svg+xml;utf8,${encodeURIComponent(code.svg)}`}
                    alt={t`Pairing QR code`}
                    className='size-full'
                  />
                ) : (
                  <Spinner className='text-neutral-500' />
                )}
              </div>
              <span className='text-xs text-muted-foreground tabular-nums'>
                {allowedAt !== null
                  ? t`Finishing on the phone…`
                  : code
                    ? t`Expires in ${countdown(code.expiresAt - now)}`
                    : t`Creating a code…`}
              </span>
            </div>
            <DialogFooter>
              <Button variant='outline' disabled={!code} onClick={() => code && void copyPairLink(code.link)}>
                <CopyIcon />
                <Trans>Copy link</Trans>
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
