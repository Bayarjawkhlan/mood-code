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
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Spinner } from '@/components/ui/spinner'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { splitFingerprint } from '@/features/remote/utils'
import type { SshHost } from '@/lib/ipc'
import { matchSshHosts, parsePort } from '../hosts'
import type { AddMethod, AddStep } from '../types'
import {
  cancelEnvironmentPairing,
  isPairLink,
  loadSshHosts,
  pairEnvironment,
  pairSshEnvironment,
  probeEnvironment,
  probeSshEnvironment
} from '../utils'

type AddEnvironmentDialogProps = { open: boolean; onOpenChange: (open: boolean) => void }

const ErrorLine = ({ error }: { error: string | null }) =>
  error ? (
    <p role='alert' className='text-xs text-destructive'>
      {error}
    </p>
  ) : null

const HostSuggestions = ({ hosts, onPick }: { hosts: Array<SshHost>; onPick: (host: SshHost) => void }) => (
  <ul className='flex flex-col overflow-hidden rounded-md border bg-popover text-[13px]'>
    {hosts.map((host) => (
      <li key={host.alias}>
        <button
          type='button'
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => onPick(host)}
          className='flex w-full items-center gap-2 px-2.5 py-1.5 text-left focus-ring hover:bg-accent'
        >
          <span className='truncate text-foreground'>{host.alias}</span>
          {host.hostName ? <span className='truncate text-xs text-muted-foreground'>{host.hostName}</span> : null}
        </button>
      </li>
    ))}
  </ul>
)

export const AddEnvironmentDialog = ({ open, onOpenChange }: AddEnvironmentDialogProps) => {
  const { t } = useLingui()

  const [method, setMethod] = useState<AddMethod>('link')
  const [host, setHost] = useState('')
  const [code, setCode] = useState('')
  const [sshHost, setSshHost] = useState('')
  const [sshUser, setSshUser] = useState('')
  const [sshPort, setSshPort] = useState('')
  const [sshHosts, setSshHosts] = useState<Array<SshHost>>([])
  const [isPicking, setIsPicking] = useState(false)
  const [step, setStep] = useState<AddStep>({ kind: 'form' })
  const [error, setError] = useState<string | null>(null)
  const attempt = useRef(0)

  useEffect(() => {
    if (!open) return
    let isCurrent = true
    void loadSshHosts().then((hosts) => {
      if (isCurrent) setSshHosts(hosts)
    })
    return () => {
      isCurrent = false
    }
  }, [open])

  const handleOpenChange = (next: boolean) => {
    if (!next) {
      attempt.current += 1
      if (step.kind !== 'form') void cancelEnvironmentPairing()
      setStep({ kind: 'form' })
      setError(null)
      setHost('')
      setCode('')
      setSshHost('')
      setSshUser('')
      setSshPort('')
    }
    onOpenChange(next)
  }

  const fail = (message: string) => {
    setError(message)
    setStep({ kind: 'form' })
  }

  const handleLinkSubmit = async () => {
    const current = ++attempt.current
    setError(null)
    setStep({ kind: 'checking' })
    const probe = await probeEnvironment(host, code)
    if (current !== attempt.current) return
    if (typeof probe === 'string') return fail(probe)
    setStep({ kind: 'waiting', probe })
    const paired = await pairEnvironment(probe)
    if (current !== attempt.current) return
    if (typeof paired === 'string') return fail(paired)
    handleOpenChange(false)
  }

  const handleSshSubmit = async () => {
    const port = parsePort(sshPort)
    if (port === undefined) return fail(t`The port must be a number from 1 to 65535.`)
    const current = ++attempt.current
    setError(null)
    setStep({ kind: 'checking' })
    const probe = await probeSshEnvironment(sshHost, sshUser, port)
    if (current !== attempt.current) return
    if (typeof probe === 'string') return fail(probe)
    setStep({ kind: 'confirmSsh', probe })
  }

  const handleSshConfirm = async () => {
    if (step.kind !== 'confirmSsh') return
    const current = ++attempt.current
    setStep({ kind: 'pairingSsh', probe: step.probe })
    const paired = await pairSshEnvironment(step.probe)
    if (current !== attempt.current) return
    if (typeof paired === 'string') return fail(paired)
    handleOpenChange(false)
  }

  const handlePickHost = (picked: SshHost) => {
    setSshHost(picked.alias)
    if (picked.user && sshUser === '') setSshUser(picked.user)
    if (picked.port !== null && sshPort === '') setSshPort(String(picked.port))
    setIsPicking(false)
  }

  const hasLink = isPairLink(host)
  const isBusy = step.kind !== 'form'
  const canSubmit =
    step.kind === 'form' &&
    (method === 'link' ? host.trim() !== '' && (hasLink || code.trim() !== '') : sshHost.trim() !== '')
  const suggestions = isPicking ? matchSshHosts(sshHosts, sshHost) : []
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
        ) : step.kind === 'confirmSsh' || step.kind === 'pairingSsh' ? (
          <div className='flex flex-col items-center gap-3 py-2 text-center'>
            <p className='text-[13px] text-foreground'>
              <Trans>Mood Code on {step.probe.machineName} has this key:</Trans>
            </p>
            <span className='font-mono text-2xl tracking-[0.2em] text-foreground'>
              {splitFingerprint(step.probe.fingerprint)}
            </span>
            <p className='text-xs text-pretty text-muted-foreground'>
              <Trans>
                SSH already proved it is your account, so nothing needs Allow over there. This Mac remembers the key and
                refuses to connect if it ever changes.
              </Trans>
            </p>
            {step.probe.turnedOn ? (
              <p className='rounded-md border px-3 py-2 text-left text-xs text-pretty text-foreground'>
                <Trans>
                  Phone and desktop access was off in Mood Code on {step.probe.machineName}. It is now on there, for
                  this computer only (SSH): Settings → Devices → Allow mobile connections.
                </Trans>
              </p>
            ) : null}
          </div>
        ) : (
          <Tabs value={method} onValueChange={(value) => setMethod(value as AddMethod)} className='gap-4'>
            <TabsList className='w-full'>
              <TabsTrigger value='link' disabled={isBusy}>
                <Trans>Remote link</Trans>
              </TabsTrigger>
              <TabsTrigger value='ssh' disabled={isBusy}>
                <Trans>SSH</Trans>
              </TabsTrigger>
            </TabsList>
            <TabsContent value='link'>
              <form
                id='add-environment-link'
                className='flex flex-col gap-4'
                onSubmit={(event) => {
                  event.preventDefault()
                  if (canSubmit) void handleLinkSubmit()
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
                    disabled={isBusy}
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
                      placeholder='ABCD-EFGH-JKLM-NPQR'
                      value={code}
                      disabled={isBusy}
                      onChange={(event) => setCode(event.target.value.toUpperCase())}
                      className='font-mono text-[13px] tracking-widest'
                    />
                  </div>
                )}
                <ErrorLine error={error} />
              </form>
            </TabsContent>
            <TabsContent value='ssh'>
              <form
                id='add-environment-ssh'
                className='flex flex-col gap-4'
                onSubmit={(event) => {
                  event.preventDefault()
                  if (canSubmit) void handleSshSubmit()
                }}
              >
                <p className='text-xs text-pretty text-muted-foreground'>
                  <Trans>
                    Mood Code uses your ssh, its keys and ~/.ssh/config, and starts Mood Code over there when it is not
                    running. Log in with a key; passwords are not asked for.
                  </Trans>
                </p>
                <div className='flex flex-col gap-1.5'>
                  <Label htmlFor='environment-ssh-host'>
                    <Trans>Host or alias</Trans>
                  </Label>
                  <Input
                    id='environment-ssh-host'
                    autoFocus
                    autoComplete='off'
                    spellCheck={false}
                    placeholder={sshHosts[0]?.alias ?? t`studio.local`}
                    value={sshHost}
                    disabled={isBusy}
                    onFocus={() => setIsPicking(true)}
                    onBlur={() => setIsPicking(false)}
                    onChange={(event) => {
                      setSshHost(event.target.value)
                      setIsPicking(true)
                    }}
                    onKeyDown={(event) => {
                      if (event.key === 'Escape' && isPicking) {
                        event.stopPropagation()
                        setIsPicking(false)
                      }
                    }}
                    className='text-[13px]'
                  />
                  {suggestions.length > 0 ? <HostSuggestions hosts={suggestions} onPick={handlePickHost} /> : null}
                </div>
                <div className='flex gap-3'>
                  <div className='flex flex-1 flex-col gap-1.5'>
                    <Label htmlFor='environment-ssh-user'>
                      <Trans>Username</Trans>
                    </Label>
                    <Input
                      id='environment-ssh-user'
                      autoComplete='off'
                      spellCheck={false}
                      placeholder={t`From ssh config`}
                      value={sshUser}
                      disabled={isBusy}
                      onChange={(event) => setSshUser(event.target.value)}
                      className='text-[13px]'
                    />
                  </div>
                  <div className='flex w-24 flex-col gap-1.5'>
                    <Label htmlFor='environment-ssh-port'>
                      <Trans>Port</Trans>
                    </Label>
                    <Input
                      id='environment-ssh-port'
                      inputMode='numeric'
                      autoComplete='off'
                      placeholder='22'
                      value={sshPort}
                      disabled={isBusy}
                      onChange={(event) => setSshPort(event.target.value)}
                      className='text-[13px]'
                    />
                  </div>
                </div>
                {step.kind === 'checking' ? (
                  <p className='text-xs text-muted-foreground'>
                    <Trans>Connecting over SSH; starting Mood Code there can take a minute…</Trans>
                  </p>
                ) : null}
                <ErrorLine error={error} />
              </form>
            </TabsContent>
          </Tabs>
        )}
        <DialogFooter>
          <Button variant='outline' onClick={() => handleOpenChange(false)}>
            <Trans>Cancel</Trans>
          </Button>
          {step.kind === 'waiting' ? null : step.kind === 'confirmSsh' || step.kind === 'pairingSsh' ? (
            <Button disabled={step.kind === 'pairingSsh'} onClick={() => void handleSshConfirm()}>
              {step.kind === 'pairingSsh' ? <Spinner /> : null}
              <Trans>Pair</Trans>
            </Button>
          ) : (
            <Button
              type='submit'
              form={method === 'link' ? 'add-environment-link' : 'add-environment-ssh'}
              disabled={!canSubmit}
            >
              {step.kind === 'checking' ? <Spinner /> : null}
              <Trans>Connect</Trans>
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
