import { Trans, useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import { Textarea } from '@/components/ui/textarea'
import { CUSTOM_AGENT_ICONS } from '@/features/models/constants'
import { useProviders } from '@/features/models/store'
import { errorMessage } from '@/features/models/utils'
import { parseEnvLines, splitCommand } from '../command-line'
import { CustomAgentIconPicker } from './custom-agent-icon-picker'

type CustomAgentFormProps = { onCreated: (id: string) => void; onBack: () => void; onClose: () => void }

export const CustomAgentForm = ({ onCreated, onBack, onClose }: CustomAgentFormProps) => {
  const { t } = useLingui()
  const create = useProviders((state) => state.create)
  const setEnv = useProviders((state) => state.setEnv)

  const [name, setName] = useState('')
  const [icon, setIcon] = useState<string>(CUSTOM_AGENT_ICONS[0])
  const [command, setCommand] = useState('')
  const [envText, setEnvText] = useState('')
  const [isCreating, setIsCreating] = useState(false)

  const words = splitCommand(command.trim())
  const env = parseEnvLines(envText)

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault()
    const [program, ...args] = words ?? []
    if (!program || !env.ok) return
    setIsCreating(true)
    try {
      const instance = await create({
        kind: 'custom',
        displayName: name.trim(),
        color: null,
        enabled: true,
        binaryPath: program,
        configDir: null,
        launchArgs: args,
        usageAccess: false,
        icon
      })
      if (env.vars.length > 0) {
        await setEnv(
          instance.id,
          env.vars.map((variable) => ({ ...variable, secret: false }))
        )
      }
      onCreated(instance.id)
      onClose()
    } catch (error) {
      toast.error(t`Could not add the agent`, { description: errorMessage(error) })
    } finally {
      setIsCreating(false)
    }
  }

  const commandError = words === null ? t`A quote is not closed.` : null
  const envError = env.ok ? null : t`Write each variable as NAME=value. This line is not: ${env.line}`
  const canAdd = name.trim() !== '' && words !== null && words.length > 0 && env.ok && !isCreating
  return (
    <form onSubmit={(event) => void handleSubmit(event)} className='flex flex-col gap-5'>
      <DialogHeader>
        <DialogTitle>
          <Trans>Add custom agent</Trans>
        </DialogTitle>
        <DialogDescription>
          <Trans>
            Any agent CLI that speaks the Agent Client Protocol (ACP). It runs like Gemini: streaming, approvals and the
            modes the agent offers. Custom agents have no usage meter.
          </Trans>
        </DialogDescription>
      </DialogHeader>
      <FieldGroup>
        <Field>
          <FieldLabel htmlFor='custom-agent-name'>
            <Trans>Name</Trans>
          </FieldLabel>
          <Input
            id='custom-agent-name'
            value={name}
            onChange={(event) => setName(event.target.value)}
            autoFocus
            autoComplete='off'
            className='md:text-[13px]'
          />
        </Field>
        <Field>
          <FieldLabel>
            <Trans>Icon</Trans>
          </FieldLabel>
          <CustomAgentIconPicker value={icon} onChange={setIcon} />
        </Field>
        <Field>
          <FieldLabel htmlFor='custom-agent-command'>
            <Trans>Launch command</Trans>
          </FieldLabel>
          <Input
            id='custom-agent-command'
            value={command}
            onChange={(event) => setCommand(event.target.value)}
            placeholder='goose acp'
            spellCheck={false}
            autoComplete='off'
            aria-invalid={commandError !== null}
            className='font-mono md:text-[13px]'
          />
          <FieldDescription className='text-xs'>
            {commandError ??
              t`The command that starts the agent in ACP mode. A program name is looked up on your PATH; quote paths with spaces.`}
          </FieldDescription>
        </Field>
        <Field>
          <FieldLabel htmlFor='custom-agent-env'>
            <Trans>Environment variables</Trans>
          </FieldLabel>
          <Textarea
            id='custom-agent-env'
            value={envText}
            onChange={(event) => setEnvText(event.target.value)}
            placeholder='API_KEY=…'
            spellCheck={false}
            rows={3}
            aria-invalid={envError !== null}
            className='font-mono md:text-[13px]'
          />
          <FieldDescription className='text-xs'>
            {envError ??
              t`One NAME=value per line. To keep a value in the keychain instead, add it as a secret on the agent’s page afterwards.`}
          </FieldDescription>
        </Field>
      </FieldGroup>
      <DialogFooter>
        <Button type='button' variant='ghost' onClick={onBack}>
          <Trans>Back</Trans>
        </Button>
        <Button type='submit' disabled={!canAdd}>
          {isCreating ? <Spinner data-icon='inline-start' /> : null}
          <Trans>Add</Trans>
        </Button>
      </DialogFooter>
    </form>
  )
}
