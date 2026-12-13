import { Trans, useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { useNavigate } from '@tanstack/react-router'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { AccessPicker } from '@/features/composer/components/access-picker'
import { ModelPicker } from '@/features/models/components/model-picker'
import type { ModelChoice } from '@/features/models/types'
import { newThreadChoice } from '@/features/threads/utils'
import { ProjectAvatar } from '@/features/workspace/components/project-avatar'
import { useWorkspace } from '@/features/workspace/store'
import { localProjects } from '@/features/workspace/utils'
import { useTranslate } from '@/lib/i18n'
import type { Access, Bot, BotSettings } from '@/lib/ipc'
import { cn } from '@/lib/utils'
import { PlusIcon, XIcon } from 'lucide-react'
import { BOT_TEMPLATES, DEFAULT_OTHERS_ACCESS, DEFAULT_OWNER_ACCESS, NAME_MAX_CHARS } from '../constants'
import type { BotTemplateId } from '../types'
import { createBot, deleteBot, openBot, saveBot } from '../utils'
import { botHandle, defaultHomeFolder } from '../views'
import { BotAvatar } from './bot-avatar'

type BotDialogProps = { bot: Bot | null; onClose: () => void }

const initialChoice = (bot: Bot | null): ModelChoice =>
  bot
    ? { instanceId: bot.instanceId, model: bot.model, effort: null, fast: false, ultracode: false, access: 'auto' }
    : newThreadChoice()

export const BotDialog = ({ bot, onClose }: BotDialogProps) => {
  const { t } = useLingui()
  const translate = useTranslate()
  const navigate = useNavigate()

  const projects = useWorkspace((state) => state.projects)

  const [name, setName] = useState(bot?.name ?? '')
  const [template, setTemplate] = useState<BotTemplateId>('maintainer')
  const [choice, setChoice] = useState(() => initialChoice(bot))
  const [projectIds, setProjectIds] = useState<Array<string>>(() => bot?.projects.map((project) => project.id) ?? [])
  const [accessOwner, setAccessOwner] = useState<Access>(bot?.accessOwner ?? DEFAULT_OWNER_ACCESS)
  const [accessOthers, setAccessOthers] = useState<Access>(bot?.accessOthersMax ?? DEFAULT_OTHERS_ACCESS)
  const [home, setHome] = useState<string | null>(bot?.homeFolder ?? null)
  const [isSaving, setIsSaving] = useState(false)
  const [isConfirmingDelete, setIsConfirmingDelete] = useState(false)

  const handle = botHandle(name)
  const homeFolder = home ?? defaultHomeFolder(handle)
  const usable = localProjects(projects).filter((project) => project.archived !== true)
  const picked = usable.filter((project) => projectIds.includes(project.id))
  const addable = usable.filter((project) => !projectIds.includes(project.id))

  const settings = (): BotSettings => ({
    name: name.trim(),
    instanceId: choice.instanceId,
    model: choice.model,
    homeFolder: homeFolder.trim(),
    projects: picked.map((project) => ({ id: project.id, name: project.name, path: project.path })),
    accessOwner,
    accessOthersMax: accessOthers
  })

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault()
    if (name.trim() === '' || homeFolder.trim() === '') return
    setIsSaving(true)
    const saved = bot ? await saveBot(bot.id, settings()) : await createBot(settings(), template)
    setIsSaving(false)
    if (!saved) return
    onClose()
    if (!bot) openBot(saved.id, navigate, 'home')
  }

  const handleDelete = async () => {
    if (!bot) return
    setIsConfirmingDelete(false)
    if (await deleteBot(bot)) onClose()
  }

  const shownName = name.trim() === '' ? t`the bot` : name.trim()
  return (
    <>
      <Dialog open onOpenChange={(open) => (open ? null : onClose())}>
        <DialogContent className='max-h-[90vh] grid-cols-[minmax(0,1fr)] overflow-y-auto sm:max-w-2xl'>
          <form onSubmit={(event) => void handleSubmit(event)} className='flex flex-col'>
            <DialogHeader className='flex-row items-center gap-3 pb-4'>
              <BotAvatar size='lg' />
              <div className='flex flex-col gap-1'>
                <DialogTitle>{bot ? <Trans>Bot settings</Trans> : <Trans>New bot</Trans>}</DialogTitle>
                <DialogDescription>
                  <Trans>An agent with its own name, soul and memory, that you can ask for work.</Trans>
                </DialogDescription>
              </div>
            </DialogHeader>

            <Row label={t`Name`} htmlFor='bot-name' hint={<Trans>People mention it as @{handle}.</Trans>}>
              <Input
                id='bot-name'
                autoFocus
                value={name}
                maxLength={NAME_MAX_CHARS}
                onChange={(event) => setName(event.target.value)}
                placeholder='Moss'
                spellCheck={false}
                autoComplete='off'
                className='h-8 max-w-60 md:text-[13px]'
              />
            </Row>

            {bot ? null : (
              <Row label={t`Starts from`} hint={<Trans>Fills SOUL.md. You can edit it any time.</Trans>}>
                <div role='radiogroup' aria-label={t`Starts from`} className='grid grid-cols-3 gap-2'>
                  {BOT_TEMPLATES.map((option) => (
                    <button
                      key={option.id}
                      type='button'
                      role='radio'
                      aria-checked={template === option.id}
                      onClick={() => setTemplate(option.id)}
                      className={cn(
                        'flex flex-col items-start gap-0.5 rounded-[3px] border border-line px-3 py-2 text-left focus-ring hover:bg-raise',
                        template === option.id && 'border-foreground'
                      )}
                    >
                      <span className='text-[13px]'>{translate(option.label)}</span>
                      <span className='text-[11.5px] text-muted-foreground'>{translate(option.description)}</span>
                    </button>
                  ))}
                </div>
              </Row>
            )}

            <Row label={t`Agent`}>
              <div className='flex w-fit items-center rounded-[3px] border border-line px-1 py-0.5'>
                <ModelPicker value={choice} onChange={(next) => setChoice(next)} />
              </div>
            </Row>

            <Row label={t`Projects`} hint={<Trans>Workers change code only in these, each in its own worktree.</Trans>}>
              <div className='flex flex-wrap items-center gap-1.5'>
                {picked.map((project) => (
                  <span
                    key={project.id}
                    className='flex h-7 items-center gap-1.5 rounded-[3px] border border-line pr-1 pl-2 text-[13px]'
                  >
                    <ProjectAvatar project={project} size='sm' />
                    {project.name}
                    <button
                      type='button'
                      aria-label={t`Remove ${project.name}`}
                      onClick={() => setProjectIds((ids) => ids.filter((id) => id !== project.id))}
                      className='icon-action'
                    >
                      <XIcon />
                    </button>
                  </span>
                ))}
                {addable.length > 0 ? (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button type='button' variant='ghost' size='sm'>
                        <PlusIcon data-icon='inline-start' />
                        <Trans>Add</Trans>
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align='start' className='max-h-72'>
                      <DropdownMenuGroup>
                        {addable.map((project) => (
                          <DropdownMenuItem
                            key={project.id}
                            onSelect={() => setProjectIds((ids) => [...ids, project.id])}
                          >
                            <ProjectAvatar project={project} size='sm' />
                            {project.name}
                          </DropdownMenuItem>
                        ))}
                      </DropdownMenuGroup>
                    </DropdownMenuContent>
                  </DropdownMenu>
                ) : picked.length === 0 ? (
                  <span className='text-[13px] text-muted-foreground'>
                    <Trans>Add a project in the sidebar first.</Trans>
                  </span>
                ) : null}
              </div>
            </Row>

            <Row label={t`Your access`} hint={<Trans>When you ask in chat.</Trans>}>
              <div className='w-fit rounded-[3px] border border-line'>
                <AccessPicker value={accessOwner} onChange={setAccessOwner} />
              </div>
            </Row>

            <Row
              label={t`Others’ access`}
              hint={<Trans>The most anyone else gets once others can ask. Supervised asks you before commands.</Trans>}
            >
              <div className='w-fit rounded-[3px] border border-line'>
                <AccessPicker value={accessOthers} onChange={setAccessOthers} />
              </div>
            </Row>

            <Row
              label={t`Home folder`}
              htmlFor='bot-home'
              hint={<Trans>Its scratch space. Soul and memory live in your Memory vault.</Trans>}
            >
              <Input
                id='bot-home'
                value={homeFolder}
                onChange={(event) => setHome(event.target.value)}
                spellCheck={false}
                autoComplete='off'
                className='h-8 font-mono md:text-[13px]'
              />
            </Row>

            <div className='flex items-center gap-2 pt-4'>
              {bot ? (
                <Button type='button' variant='destructive' onClick={() => setIsConfirmingDelete(true)}>
                  <Trans>Delete bot</Trans>
                </Button>
              ) : null}
              <span className='flex-1' />
              <Button type='button' variant='secondary' onClick={onClose}>
                <Trans>Cancel</Trans>
              </Button>
              <Button type='submit' disabled={isSaving || name.trim() === '' || homeFolder.trim() === ''}>
                {bot ? <Trans>Save</Trans> : <Trans>Create bot</Trans>}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
      <AlertDialog open={isConfirmingDelete} onOpenChange={setIsConfirmingDelete}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              <Trans>Delete {shownName}?</Trans>
            </AlertDialogTitle>
            <AlertDialogDescription>
              <Trans>
                Its chat is deleted and its soul and memory go to the Trash. Its workers stay as threads in their
                projects, and its home folder stays.
              </Trans>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>
              <Trans>Cancel</Trans>
            </AlertDialogCancel>
            <AlertDialogAction variant='destructive' onClick={() => void handleDelete()}>
              <Trans>Delete</Trans>
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}

type RowProps = { label: string; htmlFor?: string; hint?: ReactNode; children: ReactNode }

const Row = ({ label, htmlFor, hint, children }: RowProps) => (
  <div className='grid grid-cols-[8.5rem_minmax(0,1fr)] gap-x-4 border-t border-line py-3'>
    <label htmlFor={htmlFor} className='pt-1.5 text-[13px] text-fg2'>
      {label}
    </label>
    <div className='flex min-w-0 flex-col gap-1.5'>
      {children}
      {hint ? <p className='text-[12px] text-muted-foreground'>{hint}</p> : null}
    </div>
  </div>
)
