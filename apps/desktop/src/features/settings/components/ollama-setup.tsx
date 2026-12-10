import { t } from '@lingui/core/macro'
import { Plural, Trans } from '@lingui/react/macro'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { SignInCommand } from '@/features/models/components/sign-in-command'
import type { OllamaStatus, ProviderInstanceStatus } from '@/lib/ipc'
import { cn } from '@/lib/utils'
import { CheckCircle2Icon, SquareTerminalIcon } from 'lucide-react'

export const ollamaDescription = (status: ProviderInstanceStatus, ollama: OllamaStatus) => {
  const { baseUrl } = ollama
  if (status.state === 'disabled') return t`Turned off: it is hidden from the model picker and cannot start threads.`
  if (status.state === 'notInstalled' && ollama.setup !== 'notInstalled')
    return t`Ollama threads run in Claude Code, and claude was not found. Install it in a terminal, then check again.`
  switch (ollama.setup) {
    case 'notInstalled':
      return t`Ollama was not found and no server answers at ${baseUrl}. Install it, or download the app from ollama.com.`
    case 'notRunning':
      return t`No Ollama server answers at ${baseUrl}. Start it in a terminal, or open the Ollama app.`
    case 'noModels':
      return t`The server at ${baseUrl} has no models yet. Pull one that can use tools.`
    case 'ready': {
      const { version } = ollama
      return version ? t`${baseUrl} · Ollama ${version}` : baseUrl
    }
  }
}

type OllamaContextNoteProps = { ollama: OllamaStatus; className?: string }

export const OllamaContextNote = ({ ollama, className }: OllamaContextNoteProps) => {
  const { contextLength, minContext } = ollama
  const isTooSmall = contextLength !== null && contextLength < minContext
  return (
    <p className={cn('text-xs leading-5', isTooSmall ? 'text-git-modified' : 'text-muted-foreground', className)}>
      {isTooSmall ? (
        <Trans>
          A loaded model runs with a context of {contextLength} tokens; agents need at least {minContext}. Restart the
          server with <code className='font-mono'>OLLAMA_CONTEXT_LENGTH={minContext}</code> or raise Context length in
          the Ollama app’s settings.
        </Trans>
      ) : (
        <Trans>
          Agents need a context of at least {minContext} tokens. Start the server with{' '}
          <code className='font-mono'>OLLAMA_CONTEXT_LENGTH={minContext}</code> or set Context length in the Ollama
          app’s settings; <code className='font-mono'>ollama ps</code> shows what a loaded model uses.
        </Trans>
      )}
    </p>
  )
}

type OllamaSetupStepProps = {
  status: ProviderInstanceStatus
  ollama: OllamaStatus
  onRun: (command: string) => void
}

export const OllamaSetupStep = ({ status, ollama, onRun }: OllamaSetupStepProps) => {
  if (status.state === 'authenticated') {
    const { models } = ollama
    return (
      <div className='flex flex-col gap-2 text-[13px]'>
        <p className='flex items-center gap-2 text-foreground'>
          <CheckCircle2Icon className='size-4 text-git-added' />
          <Plural value={models} one='Ollama is ready with # model.' other='Ollama is ready with # models.' />
        </p>
        <OllamaContextNote ollama={ollama} />
      </div>
    )
  }
  const command = status.state === 'notInstalled' ? status.installHint : status.signInCommand
  return (
    <div className='flex flex-col gap-2 text-[13px]'>
      <span className='text-foreground'>{ollamaDescription(status, ollama)}</span>
      {status.state === 'notInstalled' ? (
        <span className='text-xs text-muted-foreground'>
          <Trans>Mood Code does not install it. Run this in a terminal; this step notices when it is there.</Trans>
        </span>
      ) : null}
      {command ? <SignInCommand command={command} /> : null}
      <span className='flex items-center gap-2'>
        {command && status.state !== 'notInstalled' ? (
          <Button variant='outline' size='sm' onClick={() => onRun(command)}>
            <SquareTerminalIcon data-icon='inline-start' />
            <Trans>Run in a terminal</Trans>
          </Button>
        ) : null}
        <span className='flex items-center gap-2 text-xs text-muted-foreground'>
          <Spinner className='size-3' />
          <Trans>Waiting for Ollama…</Trans>
        </span>
      </span>
      <OllamaContextNote ollama={ollama} />
    </div>
  )
}
