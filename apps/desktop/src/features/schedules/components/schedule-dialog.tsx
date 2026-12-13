import { Trans, useLingui } from '@lingui/react/macro'
import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { toast } from 'sonner'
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
import { AccessPicker } from '@/features/composer/components/access-picker'
import { useEnvironments } from '@/features/environments/store'
import { isConnected, statusLabel } from '@/features/environments/utils'
import { ModelPicker } from '@/features/models/components/model-picker'
import type { ModelChoice } from '@/features/models/types'
import { useWorkspace } from '@/features/workspace/store'
import { localProjects } from '@/features/workspace/utils'
import { useTranslate } from '@/lib/i18n'
import { ipc } from '@/lib/ipc'
import type { Repeat } from '@/lib/ipc'
import { DEFAULT_TIME } from '../constants'
import type { Schedule, ScheduleTemplate } from '../types'
import {
  createSchedule,
  defaultScheduleChoice,
  instructionsError,
  pickFolder,
  runEnvironment,
  saveSchedule,
  useRepeatPreview
} from '../utils'
import { RepeatField } from './repeat-field'
import { TemplateMenu } from './template-menu'

const NO_FOLDER = 'none'
const CHOOSE_FOLDER = 'choose'
const THIS_MAC = 'local'

type ScheduleDialogProps = {
  schedule: Schedule | null
  withTemplate?: boolean
  onClose: () => void
  onCreated?: (schedule: Schedule) => void
}

export const ScheduleDialog = ({ schedule, withTemplate = false, onClose, onCreated }: ScheduleDialogProps) => {
  const { t } = useLingui()
  const translate = useTranslate()
  const projects = useWorkspace((state) => state.projects)
  const environments = useEnvironments((state) => state.environments)

  const [name, setName] = useState(schedule?.name ?? '')
  const [description, setDescription] = useState(schedule?.description ?? '')
  const [instructions, setInstructions] = useState<string | null>(schedule ? null : '')
  const [folder, setFolder] = useState<string | null>(schedule?.folder ?? null)
  // A removed environment shows as This Mac, which is where the schedule runs until it is saved again.
  const [runsOn, setRunsOn] = useState<string | null>(() =>
    schedule ? (runEnvironment(schedule, useEnvironments.getState().environments)?.id ?? null) : null
  )
  const [choice, setChoice] = useState<ModelChoice>(() => schedule?.choice ?? defaultScheduleChoice())
  const [repeat, setRepeat] = useState<Repeat>(schedule?.repeat ?? { type: 'daily', ...DEFAULT_TIME })
  const [isSaving, setIsSaving] = useState(false)
  const [isTemplateMenuOpen, setIsTemplateMenuOpen] = useState(withTemplate && schedule === null)
  const [pendingTemplate, setPendingTemplate] = useState<ScheduleTemplate | null>(null)
  const preview = useRepeatPreview(repeat)

  // Keyed on the id: the store replaces the schedule object after every run, which must not reload over typed text.
  const scheduleId = schedule?.id ?? null
  useEffect(() => {
    if (scheduleId === null) return
    let cancelled = false
    ipc
      .scheduleFiles(scheduleId)
      .then((files) => {
        if (!cancelled) setInstructions(files.instructions)
      })
      .catch((error: unknown) => {
        toast.error(instructionsError(error))
        if (!cancelled) setInstructions('')
      })
    return () => {
      cancelled = true
    }
  }, [scheduleId])

  const handleFolderChange = async (value: string) => {
    if (value === NO_FOLDER) {
      setFolder(null)
      return
    }
    if (value !== CHOOSE_FOLDER) {
      setFolder(value)
      return
    }
    const picked = await pickFolder()
    if (picked) setFolder(picked)
  }

  const applyTemplate = (template: ScheduleTemplate) => {
    setName(translate(template.name))
    setDescription(translate(template.description))
    setInstructions(translate(template.instructions))
    setRepeat(template.repeat)
    setPendingTemplate(null)
  }

  const handlePickTemplate = (template: ScheduleTemplate) => {
    setIsTemplateMenuOpen(false)
    const hasWritten = name.trim() !== '' || description.trim() !== '' || (instructions ?? '').trim() !== ''
    if (hasWritten) setPendingTemplate(template)
    else applyTemplate(template)
  }

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault()
    if (!canSave || instructions === null) return
    setIsSaving(true)
    const draft = {
      name: name.trim(),
      description: description.trim(),
      folder,
      runsOn,
      choice,
      repeat,
      instructions
    }
    try {
      if (schedule) {
        await saveSchedule(schedule.id, draft)
      } else {
        onCreated?.(await createSchedule(draft))
      }
      onClose()
    } catch (error) {
      const detail = String(error)
      toast.error(t`Could not save the automation: ${detail}`)
      setIsSaving(false)
    }
  }

  const canSave =
    name.trim() !== '' && description.trim() !== '' && instructions !== null && preview.error === null && !isSaving
  const shortcuts = localProjects(projects).map((project) => ({ path: project.path, label: project.name }))
  const isOtherFolder = folder !== null && !shortcuts.some((option) => option.path === folder)
  const hasRunOn = runsOn !== null || environments.some((environment) => isConnected(environment.status))
  return (
    <Dialog open onOpenChange={(open) => (open ? null : onClose())}>
      <DialogContent className='max-h-[90vh] grid-cols-[minmax(0,1fr)] overflow-x-hidden overflow-y-auto sm:max-w-xl'>
        <form onSubmit={(event) => void handleSubmit(event)} className='flex min-w-0 flex-col gap-4'>
          <DialogHeader>
            <div className='flex items-center gap-2 pr-8'>
              <DialogTitle className='flex-1'>
                {schedule ? <Trans>Edit automation</Trans> : <Trans>New automation</Trans>}
              </DialogTitle>
              {schedule ? null : (
                <TemplateMenu
                  open={isTemplateMenuOpen}
                  onOpenChange={setIsTemplateMenuOpen}
                  onPick={handlePickTemplate}
                />
              )}
            </div>
            <DialogDescription>
              <Trans>An agent runs the instructions on its own at the set times. Each run is listed in History.</Trans>
            </DialogDescription>
          </DialogHeader>

          <div className='flex flex-col gap-1.5'>
            <Label htmlFor='schedule-name'>
              <Trans>Name</Trans>
            </Label>
            <Input
              id='schedule-name'
              autoFocus
              required
              value={name}
              placeholder={t`Morning inbox summary`}
              onChange={(event) => setName(event.target.value)}
            />
          </div>

          <div className='flex flex-col gap-1.5'>
            <Label htmlFor='schedule-description'>
              <Trans>Description</Trans>
            </Label>
            <Input
              id='schedule-description'
              required
              value={description}
              placeholder={t`What this automation is for`}
              onChange={(event) => setDescription(event.target.value)}
            />
          </div>

          <div className='flex flex-col gap-1.5'>
            <Label htmlFor='schedule-instructions'>
              <Trans>Instructions</Trans>
            </Label>
            <Textarea
              id='schedule-instructions'
              value={instructions ?? ''}
              disabled={instructions === null}
              placeholder={instructions === null ? t`Loading…` : t`What the agent should do on each run, in Markdown.`}
              spellCheck={false}
              onChange={(event) => setInstructions(event.target.value)}
              className='max-h-[50vh] min-h-56 min-w-0 font-mono text-xs wrap-anywhere whitespace-pre-wrap'
            />
          </div>

          <div className='flex flex-col gap-1.5'>
            <Label htmlFor='schedule-folder'>
              <Trans>Folder</Trans>
            </Label>
            <Select value={folder ?? NO_FOLDER} onValueChange={(value) => void handleFolderChange(value)}>
              <SelectTrigger id='schedule-folder' className='w-full min-w-0 text-[13px]'>
                <SelectValue />
              </SelectTrigger>
              <SelectContent position='popper' align='start'>
                <SelectGroup>
                  <SelectItem value={NO_FOLDER} className='text-[13px]'>
                    <Trans>None (a new scratch folder each run)</Trans>
                  </SelectItem>
                  {isOtherFolder ? (
                    <SelectItem value={folder} title={folder} className='font-mono text-xs'>
                      {folder}
                    </SelectItem>
                  ) : null}
                </SelectGroup>
                {shortcuts.length > 0 ? (
                  <SelectGroup>
                    <SelectLabel>
                      <Trans>Projects on this Mac</Trans>
                    </SelectLabel>
                    {shortcuts.map((option) => (
                      <SelectItem key={option.path} value={option.path} title={option.path} className='text-[13px]'>
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                ) : null}
                <SelectSeparator />
                <SelectItem value={CHOOSE_FOLDER} className='text-[13px]'>
                  <Trans>Choose folder…</Trans>
                </SelectItem>
              </SelectContent>
            </Select>
            <p className='text-xs text-muted-foreground'>
              <Trans>The run works with the folder’s files; it does not join that project’s threads.</Trans>
            </p>
          </div>

          {hasRunOn ? (
            <div className='flex flex-col gap-1.5'>
              <Label htmlFor='schedule-run-on'>
                <Trans>Run on</Trans>
              </Label>
              <Select
                value={runsOn ?? THIS_MAC}
                onValueChange={(value) => setRunsOn(value === THIS_MAC ? null : value)}
              >
                <SelectTrigger id='schedule-run-on' className='w-full min-w-0 text-[13px]'>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent position='popper' align='start'>
                  <SelectItem value={THIS_MAC} className='text-[13px]'>
                    <Trans>This Mac</Trans>
                  </SelectItem>
                  {environments.map((environment) => (
                    <SelectItem
                      key={environment.id}
                      value={environment.id}
                      disabled={environment.via !== 'ssh'}
                      className='text-[13px]'
                    >
                      {environment.name}
                      <span className='text-muted-foreground'>
                        {' '}
                        · {environment.via === 'ssh' ? statusLabel(environment.status) : t`Needs SSH for now`}
                      </span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className='text-xs text-muted-foreground'>
                <Trans>
                  The folder is copied there for each run and the changed files come back here. This Mac still starts
                  every run, so it must be awake when one is due; an environment that is offline then skips the run.
                </Trans>
              </p>
            </div>
          ) : null}

          <div className='flex flex-col gap-1.5'>
            <Label>
              <Trans>Agent, model and access</Trans>
            </Label>
            <div className='flex flex-wrap items-center gap-1 rounded-md border px-1 py-0.5'>
              <ModelPicker value={choice} onChange={(next) => setChoice({ ...next, access: choice.access })} />
              <AccessPicker value={choice.access} onChange={(access) => setChoice({ ...choice, access })} />
            </div>
          </div>

          <div className='flex flex-col gap-1.5'>
            <Label htmlFor='schedule-repeat'>
              <Trans>Repeat</Trans>
            </Label>
            <RepeatField value={repeat} preview={preview} onChange={setRepeat} />
          </div>

          <DialogFooter>
            <Button type='button' variant='ghost' onClick={onClose}>
              <Trans>Cancel</Trans>
            </Button>
            <Button type='submit' disabled={!canSave}>
              <Trans>Save</Trans>
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
      <AlertDialog open={pendingTemplate !== null} onOpenChange={(open) => (open ? null : setPendingTemplate(null))}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              <Trans>Replace what you wrote?</Trans>
            </AlertDialogTitle>
            <AlertDialogDescription>
              <Trans>The template fills in the name, description, instructions and repeat.</Trans>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>
              <Trans>Cancel</Trans>
            </AlertDialogCancel>
            <AlertDialogAction onClick={() => (pendingTemplate ? applyTemplate(pendingTemplate) : undefined)}>
              <Trans>Replace</Trans>
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Dialog>
  )
}
