import type { MessageDescriptor } from '@lingui/core'
import { msg, t as translate } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { open } from '@tauri-apps/plugin-dialog'
import { useState } from 'react'
import type { SubmitEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { useNewThread } from '@/features/new-thread/store'
import { addProjectAt } from '@/features/workspace/utils'
import type { PluginTemplate } from '@/lib/ipc'
import type { CreatedPlugin } from '../types'
import { checkPlugin, createPlugin } from '../utils'

const TEMPLATES: ReadonlyArray<{ kind: PluginTemplate; label: MessageDescriptor; about: MessageDescriptor }> = [
  {
    kind: 'tool',
    label: msg({ message: 'Tool', context: 'plugin' }),
    about: msg`A page in the right sidebar. This one lists the TODOs of the project.`
  },
  { kind: 'theme', label: msg`Theme`, about: msg`Colours for the app, the editor and the terminal.` },
  { kind: 'iconTheme', label: msg`Icon theme`, about: msg`Icons for files and folders.` },
  { kind: 'formatter', label: msg`Formatter`, about: msg`A program that tidies a file when you save it.` },
  { kind: 'languageServer', label: msg`Language server`, about: msg`Errors, hover and completion for a language.` },
  {
    kind: 'commands',
    label: msg`Command and prompts`,
    about: msg`Entries for the command palette, and texts for the message box.`
  },
  {
    kind: 'templates',
    label: msg`Bot and automation`,
    about: msg`Templates people can start a bot or an automation from.`
  }
]

export const PluginTemplateForm = ({
  created,
  onCreated
}: {
  created: CreatedPlugin | null
  onCreated: (created: CreatedPlugin | null) => void
}) => {
  const { t } = useLingui()
  const [kind, setKind] = useState<PluginTemplate>('tool')
  const [name, setName] = useState('')
  const [parent, setParent] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [isWriting, setWriting] = useState(false)

  const handlePick = async () => {
    const path = await open({ directory: true, title: translate`Pick where the plugin’s folder goes` })
    if (path) setParent(path)
  }

  const handleSubmit = async (event: SubmitEvent) => {
    event.preventDefault()
    if (parent === null) return
    setWriting(true)
    const result = await createPlugin(kind, name.trim(), parent)
    setWriting(false)
    setError(result.error)
    if (result.created) {
      onCreated(result.created)
      setName('')
    }
  }

  const template = TEMPLATES.find((item) => item.kind === kind)

  return (
    <section className='flex flex-col gap-4'>
      <h2 className='text-sm font-semibold text-foreground'>
        <Trans>Start from a template</Trans>
      </h2>
      {created ? (
        <div role='status' className='flex flex-col gap-3 border border-line p-4'>
          <div className='flex min-w-0 flex-col gap-1'>
            <p className='text-sm text-foreground'>
              <Trans>{created.name} is ready and turned on. Save a file in its folder and the plugin reloads.</Trans>
            </p>
            <p className='truncate font-mono text-xs text-muted-foreground' title={created.path}>
              {created.path}
            </p>
          </div>
          <div className='flex flex-wrap gap-2'>
            <Button size='sm' onClick={() => useNewThread.getState().open(addProjectAt(created.path).id)}>
              <Trans>Open as a project</Trans>
            </Button>
            <Button size='sm' variant='outline' onClick={() => void checkPlugin(created)}>
              <Trans>Check plugin</Trans>
            </Button>
            <Button size='sm' variant='ghost' onClick={() => onCreated(null)}>
              <Trans>Create another</Trans>
            </Button>
          </div>
        </div>
      ) : (
        <form onSubmit={(event) => void handleSubmit(event)} className='flex flex-col gap-4'>
          <div className='flex flex-col gap-2'>
            <ToggleGroup
              type='single'
              size='sm'
              variant='outline'
              spacing={1}
              aria-label={t`Template`}
              value={kind}
              onValueChange={(value) => {
                const next = TEMPLATES.find((item) => item.kind === value)
                if (next) setKind(next.kind)
              }}
              className='flex-wrap'
            >
              {TEMPLATES.map((item) => (
                <ToggleGroupItem key={item.kind} value={item.kind} className='h-7 px-2.5 text-xs'>
                  {t(item.label)}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
            {template ? <p className='text-xs text-muted-foreground'>{t(template.about)}</p> : null}
          </div>
          <div className='flex flex-col gap-1.5'>
            <label htmlFor='new-plugin-name' className='text-xs font-medium text-foreground'>
              <Trans>Name</Trans>
            </label>
            <Input
              id='new-plugin-name'
              value={name}
              maxLength={64}
              onChange={(event) => setName(event.target.value)}
              placeholder={t`My plugin`}
              autoComplete='off'
              className='max-w-sm'
            />
          </div>
          <div className='flex min-w-0 items-center gap-3'>
            <Button type='button' size='sm' variant='outline' onClick={() => void handlePick()}>
              <Trans>Choose folder…</Trans>
            </Button>
            <p className='min-w-0 truncate font-mono text-xs text-muted-foreground' title={parent ?? undefined}>
              {parent ?? <Trans>The plugin gets a new folder inside it.</Trans>}
            </p>
          </div>
          {error === null ? null : (
            <p role='alert' className='text-xs break-words text-destructive'>
              {error}
            </p>
          )}
          <div>
            <Button type='submit' size='sm' disabled={isWriting || parent === null || name.trim() === ''}>
              {isWriting ? <Spinner /> : null}
              <Trans>Create plugin</Trans>
            </Button>
          </div>
        </form>
      )}
    </section>
  )
}
