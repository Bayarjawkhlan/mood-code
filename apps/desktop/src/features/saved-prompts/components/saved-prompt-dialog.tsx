import { Trans, useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import type { FormEvent, KeyboardEvent } from 'react'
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
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { ProjectAvatar } from '@/features/workspace/components/project-avatar'
import { useWorkspace } from '@/features/workspace/store'
import { paletteProjects } from '@/features/workspace/utils'
import { useTranslate } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { SAVED_PROMPT_KINDS } from '../constants'
import { useSavedPrompts } from '../store'
import type { SavedPromptEditing, SavedPromptKind } from '../types'
import { saveSavedPrompt } from '../utils'

const ALL_PROJECTS = 'all'

const SELECTION = '{{selection}}'

const FILE = '{{file}}'

type SavedPromptFormProps = { editing: SavedPromptEditing; onClose: () => void }

const SavedPromptForm = ({ editing, onClose }: SavedPromptFormProps) => {
  const { t } = useLingui()
  const translate = useTranslate()

  const projects = useWorkspace((state) => state.projects)

  const initial = { ...editing.prompt, ...editing.draft }
  const [name, setName] = useState(initial.name ?? '')
  const [kind, setKind] = useState<SavedPromptKind>(initial.kind ?? 'prompt')
  const [scope, setScope] = useState(initial.projectId ?? ALL_PROJECTS)
  const [text, setText] = useState(initial.text ?? '')

  const handleSubmit = (event?: FormEvent) => {
    event?.preventDefault()
    if (!canSave) return
    saveSavedPrompt(editing.prompt?.id ?? null, {
      name: name.trim(),
      kind,
      projectId: scope === ALL_PROJECTS ? null : scope,
      text: text.trim()
    })
    onClose()
  }

  const handleTextKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && event.metaKey) {
      event.preventDefault()
      handleSubmit()
    }
  }

  const ordered = paletteProjects(projects)
  // A project archived or removed since keeps its place in the list, so saving does not move the prompt.
  const scoped = projects.find((project) => project.id === scope)
  const shown = scoped && !ordered.includes(scoped) ? [...ordered, scoped] : ordered
  const canSave = name.trim() !== '' && text.trim() !== ''
  const isCommand = kind === 'command'
  return (
    <form onSubmit={handleSubmit} className='flex flex-col gap-4'>
      <DialogHeader>
        <DialogTitle>{editing.prompt ? <Trans>Edit saved prompt</Trans> : <Trans>Add saved prompt</Trans>}</DialogTitle>
        <DialogDescription>
          <Trans>
            Type / in the composer to insert a prompt, or run either kind from the command palette. Saved in Mood Code,
            not in the repository.
          </Trans>
        </DialogDescription>
      </DialogHeader>

      <div className='flex flex-col gap-1.5'>
        <Label htmlFor='saved-prompt-name'>
          <Trans>Name</Trans>
        </Label>
        <Input
          id='saved-prompt-name'
          autoFocus
          value={name}
          placeholder={isCommand ? t`Run tests` : t`Review changes`}
          autoComplete='off'
          onChange={(event) => setName(event.target.value)}
        />
      </div>

      <div className='flex items-end gap-4'>
        <div className='flex flex-col gap-1.5'>
          <Label id='saved-prompt-kind'>
            <Trans>Kind</Trans>
          </Label>
          <ToggleGroup
            type='single'
            size='sm'
            spacing={0}
            value={kind}
            onValueChange={(next) => {
              const option = SAVED_PROMPT_KINDS.find((candidate) => candidate.id === next)
              if (option) setKind(option.id)
            }}
            aria-labelledby='saved-prompt-kind'
            className='rounded-md bg-muted/50 p-0.5'
          >
            {SAVED_PROMPT_KINDS.map((option) => (
              <ToggleGroupItem
                key={option.id}
                value={option.id}
                className='h-7 gap-1.5 rounded-[5px]! px-2.5 text-xs text-muted-foreground data-[state=on]:bg-foreground/12 data-[state=on]:text-foreground'
              >
                <option.icon className='size-3.5' />
                {translate(option.label)}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </div>
        <div className='flex min-w-0 flex-1 flex-col gap-1.5'>
          <Label htmlFor='saved-prompt-scope'>
            <Trans>Available in</Trans>
          </Label>
          <Select value={scope} onValueChange={setScope}>
            <SelectTrigger id='saved-prompt-scope' className='w-full text-[13px]'>
              <SelectValue />
            </SelectTrigger>
            <SelectContent position='popper' align='end' className='max-h-80'>
              <SelectGroup>
                <SelectItem value={ALL_PROJECTS} className='text-[13px]'>
                  <Trans>All projects</Trans>
                </SelectItem>
              </SelectGroup>
              {shown.length > 0 ? (
                <>
                  <SelectSeparator />
                  <SelectGroup>
                    <SelectLabel>
                      <Trans>Projects</Trans>
                    </SelectLabel>
                    {shown.map((project) => (
                      <SelectItem key={project.id} value={project.id} className='text-[13px]'>
                        <ProjectAvatar project={project} size='sm' />
                        {project.name}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </>
              ) : null}
            </SelectContent>
          </Select>
        </div>
      </div>

      <div className='flex flex-col gap-1.5'>
        <Label htmlFor='saved-prompt-text'>{isCommand ? <Trans>Command</Trans> : <Trans>Prompt</Trans>}</Label>
        <Textarea
          id='saved-prompt-text'
          value={text}
          placeholder={isCommand ? `pnpm test ${FILE}` : t`Review ${FILE} and suggest simpler code for ${SELECTION}`}
          spellCheck={!isCommand}
          aria-describedby='saved-prompt-text-hint'
          onChange={(event) => setText(event.target.value)}
          onKeyDown={handleTextKeyDown}
          className={cn('max-h-64 min-h-28', isCommand && 'font-mono text-xs')}
        />
        <p id='saved-prompt-text-hint' className='text-xs text-muted-foreground'>
          <Trans>
            <code className='font-mono'>{SELECTION}</code> and <code className='font-mono'>{FILE}</code> are filled from
            the editor: the selected text and the open file.
          </Trans>
        </p>
      </div>

      <DialogFooter>
        <Button type='button' variant='outline' onClick={onClose}>
          <Trans>Cancel</Trans>
        </Button>
        <Button type='submit' disabled={!canSave}>
          <Trans>Save</Trans>
        </Button>
      </DialogFooter>
    </form>
  )
}

export const SavedPromptDialog = () => {
  const editing = useSavedPrompts((state) => state.editing)
  const editCount = useSavedPrompts((state) => state.editCount)
  const isOpen = useSavedPrompts((state) => state.isEditorOpen)
  const closeEditor = useSavedPrompts((state) => state.closeEditor)

  return (
    <Dialog open={isOpen} onOpenChange={(open) => (open ? null : closeEditor())}>
      <DialogContent className='sm:max-w-lg'>
        <SavedPromptForm key={editCount} editing={editing} onClose={closeEditor} />
      </DialogContent>
    </Dialog>
  )
}
