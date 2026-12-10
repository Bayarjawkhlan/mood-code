import { msg } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { open as openFolderDialog } from '@tauri-apps/plugin-dialog'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import { SignInCommand } from '@/features/models/components/sign-in-command'
import { COMING_SOON_AGENTS, PROVIDERS, SIGN_IN_POLL_MS } from '@/features/models/constants'
import { signInInTerminal, useProviders } from '@/features/models/store'
import { errorMessage, suggestedConfigDir } from '@/features/models/utils'
import { AgentLogo } from '@/features/threads/components/agent-logo'
import { useTranslate } from '@/lib/i18n'
import type { Label } from '@/lib/i18n'
import type { AgentKind, ProviderInstance } from '@/lib/ipc'
import { cn } from '@/lib/utils'
import { CheckCircle2Icon, CheckIcon, FolderOpenIcon, LogInIcon, PlusIcon } from 'lucide-react'
import { ColorSwatches } from './color-swatches'
import { CustomAgentForm } from './custom-agent-form'
import { OllamaSetupStep } from './ollama-setup'

type Step = 'provider' | 'identity' | 'config'

const STEPS: ReadonlyArray<{ id: Step; label: Label }> = [
  { id: 'provider', label: msg`Provider` },
  { id: 'identity', label: msg`Identity` },
  { id: 'config', label: msg`Config` }
]

type AddProviderDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  onCreated: (id: string) => void
}

export const AddProviderDialog = ({ open, onOpenChange, onCreated }: AddProviderDialogProps) => (
  <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent className='gap-5 sm:max-w-xl'>
      {open ? <Wizard onCreated={onCreated} onClose={() => onOpenChange(false)} /> : null}
    </DialogContent>
  </Dialog>
)

type WizardProps = { onCreated: (id: string) => void; onClose: () => void }

const Wizard = ({ onCreated, onClose }: WizardProps) => {
  const { t } = useLingui()
  const translate = useTranslate()
  const kinds = useProviders((state) => state.kinds)
  const instances = useProviders((state) => state.instances)
  const statuses = useProviders((state) => state.statuses)
  const create = useProviders((state) => state.create)
  const detect = useProviders((state) => state.detect)

  const [step, setStep] = useState<Step>('provider')
  const [kind, setKind] = useState<AgentKind>('claude')
  const [displayName, setDisplayName] = useState('')
  const [color, setColor] = useState<string | null>(null)
  const [configDir, setConfigDir] = useState('')
  const [baseUrl, setBaseUrl] = useState('')
  const [isCreating, setIsCreating] = useState(false)
  const [created, setCreated] = useState<ProviderInstance | null>(null)
  const [isCustom, setIsCustom] = useState(false)

  const createdId = created?.id ?? null
  const createdStatus = createdId ? statuses[createdId] : undefined
  const isWaiting = createdId !== null && createdStatus?.state !== 'authenticated'
  useEffect(() => {
    if (!createdId || !isWaiting) return
    const timer = window.setInterval(() => {
      detect([createdId]).catch((error: unknown) => console.error('Could not check the new provider', error))
    }, SIGN_IN_POLL_MS)
    return () => window.clearInterval(timer)
  }, [createdId, isWaiting, detect])

  const handleNext = () => {
    const own = instances.filter((instance) => instance.kind === kind)
    const label = kinds.find((info) => info.kind === kind)?.label ?? kind
    setDisplayName(own.length === 0 ? label : `${label} ${own.length + 1}`)
    // Ollama instances differ by server, not by account, so they share Claude Code's folder.
    setConfigDir(
      kind !== 'ollama' && own.some((instance) => instance.configDir === null)
        ? suggestedConfigDir(kind, instances)
        : ''
    )
    setStep('identity')
  }

  const handlePickFolder = async () => {
    const dir = await openFolderDialog({ directory: true, title: t`Choose a config folder` })
    if (typeof dir === 'string') setConfigDir(dir)
  }

  const handleCreate = async (event: React.FormEvent) => {
    event.preventDefault()
    setIsCreating(true)
    try {
      const instance = await create({
        kind,
        displayName: displayName.trim(),
        color,
        enabled: true,
        binaryPath: null,
        configDir: configDir.trim() === '' ? null : configDir.trim(),
        launchArgs: [],
        usageAccess: true,
        baseUrl: kind === 'ollama' && baseUrl.trim() !== '' ? baseUrl.trim() : null
      })
      setCreated(instance)
      onCreated(instance.id)
      setStep('config')
    } catch (error) {
      toast.error(t`Could not add the provider`, { description: errorMessage(error) })
    } finally {
      setIsCreating(false)
    }
  }

  const kindInfo = kinds.find((info) => info.kind === kind)
  const kindLabel = kindInfo?.label ?? kind
  const usesDefaultFolder = instances.some((instance) => instance.kind === kind && instance.configDir === null)
  const stepIndex = STEPS.findIndex((entry) => entry.id === step)
  if (isCustom) return <CustomAgentForm onCreated={onCreated} onBack={() => setIsCustom(false)} onClose={onClose} />
  return (
    <>
      <DialogHeader>
        <DialogTitle>
          <Trans>Add provider</Trans>
        </DialogTitle>
        <DialogDescription asChild>
          <ol className='flex items-center gap-2 text-xs'>
            {STEPS.map((entry, index) => (
              <li
                key={entry.id}
                aria-current={index === stepIndex ? 'step' : undefined}
                className='flex items-center gap-2'
              >
                {index > 0 ? <span className='h-px w-4 bg-border' aria-hidden /> : null}
                <span
                  aria-hidden
                  className={cn(
                    'flex size-5 items-center justify-center rounded-full border text-[11px] tabular-nums',
                    index === stepIndex && 'border-primary bg-primary font-medium text-primary-foreground',
                    index < stepIndex && 'border-muted-foreground/40 text-foreground'
                  )}
                >
                  {index < stepIndex ? <CheckIcon className='size-3' /> : index + 1}
                </span>
                <span className={cn(index === stepIndex ? 'font-medium text-foreground' : 'text-muted-foreground')}>
                  {translate(entry.label)}
                </span>
              </li>
            ))}
          </ol>
        </DialogDescription>
      </DialogHeader>

      {step === 'provider' ? (
        <>
          <div role='radiogroup' aria-label={t`Provider`} className='grid grid-cols-2 gap-2'>
            {PROVIDERS.filter((provider) => provider.id !== 'custom').map((provider) => {
              const own = instances.filter((instance) => instance.kind === provider.id)
              const found = own.map((instance) => statuses[instance.id]).find((status) => status?.binary)
              const isChecked = own.some((instance) => statuses[instance.id] !== undefined)
              const info = kinds.find((entry) => entry.kind === provider.id)
              const ollama = own.map((instance) => statuses[instance.id]?.ollama).find((entry) => entry)
              const ollamaVersion = ollama?.version ?? null
              const subtitle = ollama
                ? ollama.setup === 'notInstalled'
                  ? t`Not installed`
                  : ollamaVersion
                    ? t`Running · v${ollamaVersion}`
                    : t`Installed`
                : found
                  ? found.version
                    ? t`Installed · v${found.version}`
                    : t`Installed`
                  : isChecked
                    ? t`Not installed`
                    : (info?.program ?? '')
              return (
                <button
                  key={provider.id}
                  type='button'
                  role='radio'
                  aria-checked={kind === provider.id}
                  onClick={() => setKind(provider.id)}
                  onDoubleClick={handleNext}
                  className={cn(
                    'flex items-center gap-3 rounded-lg border px-3 py-2.5 text-left focus-ring hover:bg-muted/50',
                    kind === provider.id && 'border-foreground/40 bg-muted/60'
                  )}
                >
                  <AgentLogo agent={provider.id} className='size-5' />
                  <span className='flex min-w-0 flex-col'>
                    <span className='text-[13px] text-foreground'>{info?.label ?? provider.label}</span>
                    <span className='truncate text-xs text-muted-foreground'>{subtitle}</span>
                  </span>
                </button>
              )
            })}
            {COMING_SOON_AGENTS.map((agent) => (
              <div
                key={agent.id}
                aria-disabled
                className='flex items-center gap-3 rounded-lg border border-dashed px-3 py-2.5 text-left opacity-60'
              >
                <span
                  aria-hidden
                  className='flex size-5 items-center justify-center rounded-sm bg-muted text-[11px] font-semibold'
                >
                  {agent.label.charAt(0)}
                </span>
                <span className='flex min-w-0 flex-col'>
                  <span className='text-[13px] text-foreground'>{agent.label}</span>
                  <span className='truncate text-xs text-muted-foreground'>
                    <Trans>Coming soon</Trans>
                  </span>
                </span>
              </div>
            ))}
            <button
              type='button'
              onClick={() => setIsCustom(true)}
              className='flex items-center gap-3 rounded-lg border border-dashed px-3 py-2.5 text-left focus-ring hover:bg-muted/50'
            >
              <PlusIcon className='size-5 text-muted-foreground' />
              <span className='flex min-w-0 flex-col'>
                <span className='text-[13px] text-foreground'>
                  <Trans>Add custom agent</Trans>
                </span>
                <span className='truncate text-xs text-muted-foreground'>
                  <Trans>Any ACP agent CLI</Trans>
                </span>
              </span>
            </button>
          </div>
          <DialogFooter>
            <Button variant='ghost' onClick={onClose}>
              <Trans>Cancel</Trans>
            </Button>
            <Button onClick={handleNext}>
              <Trans>Next</Trans>
            </Button>
          </DialogFooter>
        </>
      ) : null}

      {step === 'identity' ? (
        <form onSubmit={(event) => void handleCreate(event)} className='flex flex-col gap-5'>
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor='provider-name'>
                <Trans>Display name</Trans>
              </FieldLabel>
              <Input
                id='provider-name'
                value={displayName}
                onChange={(event) => setDisplayName(event.target.value)}
                autoFocus
                autoComplete='off'
                className='md:text-[13px]'
              />
            </Field>
            <Field>
              <FieldLabel>
                <Trans>Colour</Trans>
              </FieldLabel>
              <ColorSwatches value={color} label={t`Colour`} onChange={setColor} />
            </Field>
            {kind === 'ollama' ? (
              <Field>
                <FieldLabel htmlFor='provider-server'>
                  <Trans>Server address</Trans>
                </FieldLabel>
                <Input
                  id='provider-server'
                  value={baseUrl}
                  onChange={(event) => setBaseUrl(event.target.value)}
                  placeholder='http://localhost:11434'
                  spellCheck={false}
                  autoComplete='off'
                  className='font-mono md:text-[13px]'
                />
                <FieldDescription className='text-xs'>
                  <Trans>
                    Threads run in Claude Code against this Ollama server, on the models it has pulled. Empty uses the
                    local server.
                  </Trans>
                </FieldDescription>
              </Field>
            ) : null}
            <Field>
              <FieldLabel htmlFor='provider-folder'>
                <Trans>Config folder</Trans>
              </FieldLabel>
              <div className='flex gap-1.5'>
                <Input
                  id='provider-folder'
                  value={configDir}
                  onChange={(event) => setConfigDir(event.target.value)}
                  placeholder={kindInfo?.defaultConfigDir ?? t`Default`}
                  spellCheck={false}
                  autoComplete='off'
                  className='font-mono md:text-[13px]'
                />
                <Button type='button' variant='outline' onClick={() => void handlePickFolder()}>
                  <FolderOpenIcon data-icon='inline-start' />
                  <Trans>Choose…</Trans>
                </Button>
              </div>
              <FieldDescription className='text-xs'>
                {usesDefaultFolder && kind !== 'ollama'
                  ? t`Another ${kindLabel} instance uses the default folder, so a second account needs a folder of its own. It is created when you sign in.`
                  : kindInfo?.defaultConfigDir
                    ? t`Empty uses the CLI’s default folder (${kindInfo.defaultConfigDir}).`
                    : t`Empty uses the CLI’s default folder.`}
                {kindInfo?.configEnv ? ` ${t`Sets ${kindInfo.configEnv}.`}` : ''}
              </FieldDescription>
            </Field>
          </FieldGroup>
          <DialogFooter>
            <Button type='button' variant='ghost' onClick={() => setStep('provider')}>
              <Trans>Back</Trans>
            </Button>
            <Button type='submit' disabled={isCreating || displayName.trim() === ''}>
              {isCreating ? <Spinner data-icon='inline-start' /> : null}
              <Trans>Add</Trans>
            </Button>
          </DialogFooter>
        </form>
      ) : null}

      {step === 'config' && created ? (
        <>
          <ConfigStep instance={created} onClose={onClose} />
          <DialogFooter>
            <Button onClick={onClose}>{createdStatus?.state === 'authenticated' ? t`Done` : t`Finish later`}</Button>
          </DialogFooter>
        </>
      ) : null}
    </>
  )
}

type ConfigStepProps = { instance: ProviderInstance; onClose: () => void }

const ConfigStep = ({ instance, onClose }: ConfigStepProps) => {
  const status = useProviders((state) => state.statuses[instance.id])

  const handleSignIn = (command: string) => {
    onClose()
    signInInTerminal(instance, command)
  }

  if (!status) {
    return (
      <p className='flex items-center gap-2 text-[13px] text-muted-foreground'>
        <Spinner className='size-3.5' />
        <Trans>Checking {instance.displayName}…</Trans>
      </p>
    )
  }
  if (status.ollama) return <OllamaSetupStep status={status} ollama={status.ollama} onRun={handleSignIn} />
  switch (status.state) {
    case 'authenticated':
      return (
        <p className='flex items-center gap-2 text-[13px] text-foreground'>
          <CheckCircle2Icon className='size-4 text-git-added' />
          {status.email ? <Trans>Signed in as {status.email}</Trans> : <Trans>Signed in</Trans>}
          {status.plan ? ` · ${status.plan}` : ''}.
        </p>
      )
    case 'notInstalled':
      return (
        <div className='flex flex-col gap-2 text-[13px]'>
          <span className='text-foreground'>
            <Trans>{instance.displayName} is not installed.</Trans>
          </span>
          <span className='text-xs text-muted-foreground'>
            <Trans>Mood Code does not install CLIs. Run this in a terminal; this step notices when it is there.</Trans>
          </span>
          <SignInCommand command={status.installHint} />
          <span className='flex items-center gap-2 text-xs text-muted-foreground'>
            <Spinner className='size-3' />
            <Trans>Waiting for the install…</Trans>
          </span>
        </div>
      )
    case 'notSignedIn':
    case 'disabled': {
      const command = status.signInCommand
      return (
        <div className='flex flex-col gap-2 text-[13px]'>
          <span className='text-foreground'>
            <Trans>Sign in with the CLI’s own login.</Trans>
          </span>
          <span className='text-xs text-muted-foreground'>
            <Trans>
              Sign in opens a terminal tab running this command and closes Settings; Mood Code tells you when the
              sign-in is done.
            </Trans>
          </span>
          {command ? <SignInCommand command={command} /> : null}
          <span className='flex items-center gap-2'>
            {command ? (
              <Button variant='outline' size='sm' onClick={() => handleSignIn(command)}>
                <LogInIcon data-icon='inline-start' />
                <Trans>Sign in in a terminal</Trans>
              </Button>
            ) : null}
            <span className='flex items-center gap-2 text-xs text-muted-foreground'>
              <Spinner className='size-3' />
              <Trans>Waiting for sign-in…</Trans>
            </span>
          </span>
        </div>
      )
    }
  }
}
