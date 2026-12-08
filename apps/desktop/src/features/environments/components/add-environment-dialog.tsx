import { Trans, useLingui } from '@lingui/react/macro'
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
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Spinner } from '@/components/ui/spinner'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { splitFingerprint } from '@/features/remote/utils'
import type { AddStep } from '../types'
import { isPairLink, pairEnvironment, probeEnvironment } from '../utils'

type AddEnvironmentDialogProps = { open: boolean; onOpenChange: (open: boolean) => void }

export const AddEnvironmentDialog = ({ open, onOpenChange }: AddEnvironmentDialogProps) => {
  const { t } = useLingui()

  const [host, setHost] = useState('')
  const [code, setCode] = useState('')
  const [step, setStep] = useState<AddStep>({ kind: 'form' })
  const [error, setError] = useState<string | null>(null)
  const attempt = useRef(0)

  const handleOpenChange = (next: boolean) => {
    if (!next) {
      attempt.current += 1
      setStep({ kind: 'form' })
      setError(null)
      setHost('')
      setCode('')
    }
    onOpenChange(next)
  }

  const handleSubmit = async () => {
    const current = ++attempt.current
    setError(null)
    setStep({ kind: 'checking' })
    const probe = await probeEnvironment(host, code)
    if (current !== attempt.current) return
    if (typeof probe === 'string') {
      setError(probe)
      setStep({ kind: 'form' })
      return
    }
    setStep({ kind: 'waiting', probe })
    const paired = await pairEnvironment(probe)
    if (current !== attempt.current) return
    if (typeof paired === 'string') {
      setError(paired)
      setStep({ kind: 'form' })
      return
    }
    handleOpenChange(false)
  }

  const hasLink = isPairLink(host)
  const canSubmit = step.kind === 'form' && host.trim() !== '' && (hasLink || code.trim() !== '')
  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className='sm:max-w-md'>
        <DialogHeader>
          <DialogTitle>
            <Trans>Add environment</Trans>
          </DialogTitle>
          <DialogDescription>
            <Trans>Run threads on another computer with Mood Code, from this window.</Trans>
          </DialogDescription>
        </DialogHeader>
        {step.kind === 'waiting' ? (
          <div className='flex flex-col items-center gap-3 py-2 text-center'>
            <Spinner className='text-muted-foreground' />
            <p className='text-[13px] text-foreground'>
              <Trans>Click Allow on {step.probe.machineName} if it shows this Mac’s key:</Trans>
            </p>
            <span className='font-mono text-2xl tracking-[0.2em] text-foreground'>
              {splitFingerprint(step.probe.deviceFingerprint)}
            </span>
            <p className='text-xs text-muted-foreground'>
              <Trans>
                Its own key must read{' '}
                <span className='font-mono text-foreground'>{splitFingerprint(step.probe.fingerprint)}</span> in its
                Pair a desktop window. If either key differs, cancel.
              </Trans>
            </p>
          </div>
        ) : (
          <Tabs defaultValue='link' className='gap-4'>
            <TabsList className='w-full'>
              <TabsTrigger value='link'>
                <Trans>Remote link</Trans>
              </TabsTrigger>
              <TabsTrigger value='ssh'>
                <Trans>SSH</Trans>
              </TabsTrigger>
            </TabsList>
            <TabsContent value='link'>
              <form
                id='add-environment'
                className='flex flex-col gap-4'
                onSubmit={(event) => {
                  event.preventDefault()
                  if (canSubmit) void handleSubmit()
                }}
              >
                <p className='text-xs text-pretty text-muted-foreground'>
                  <Trans>
                    On the other computer, open Settings → Devices → Pair a desktop. Enter its address and code, or
                    paste its link.
                  </Trans>
                </p>
                <div className='flex flex-col gap-1.5'>
                  <Label htmlFor='environment-host'>
                    <Trans>Address or link</Trans>
                  </Label>
                  <Input
                    id='environment-host'
                    autoFocus
                    autoComplete='off'
                    spellCheck={false}
                    placeholder={t`studio.local or 192.168.1.20:47321`}
                    value={host}
                    disabled={step.kind !== 'form'}
                    onChange={(event) => setHost(event.target.value)}
                    className='text-[13px]'
                  />
                </div>
                {hasLink ? null : (
                  <div className='flex flex-col gap-1.5'>
                    <Label htmlFor='environment-code'>
                      <Trans>Pairing code</Trans>
                    </Label>
                    <Input
                      id='environment-code'
                      autoComplete='off'
                      spellCheck={false}
                      placeholder='ABCD-EFGH'
                      value={code}
                      disabled={step.kind !== 'form'}
                      onChange={(event) => setCode(event.target.value.toUpperCase())}
                      className='font-mono text-[13px] tracking-widest'
                    />
                  </div>
                )}
                {error ? (
                  <p role='alert' className='text-xs text-destructive'>
                    {error}
                  </p>
                ) : null}
              </form>
            </TabsContent>
            <TabsContent value='ssh'>
              <p className='rounded-lg border bg-muted/40 px-3 py-4 text-center text-xs text-muted-foreground'>
                <Trans>Connecting over SSH is coming in a later version. Use a remote link for now.</Trans>
              </p>
            </TabsContent>
          </Tabs>
        )}
        <DialogFooter>
          <Button variant='outline' onClick={() => handleOpenChange(false)}>
            <Trans>Cancel</Trans>
          </Button>
          {step.kind === 'waiting' ? null : (
            <Button type='submit' form='add-environment' disabled={!canSubmit}>
              {step.kind === 'checking' ? <Spinner /> : null}
              <Trans>Connect</Trans>
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
