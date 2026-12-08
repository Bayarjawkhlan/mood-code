import { Trans, useLingui } from '@lingui/react/macro'
import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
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
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { AccessPicker } from '@/features/composer/components/access-picker'
import { ModelPicker } from '@/features/models/components/model-picker'
import type { ModelChoice } from '@/features/models/types'
import { useWorkspace } from '@/features/workspace/store'
import { localProjects } from '@/features/workspace/utils'
import { ipc } from '@/lib/ipc'
import type { Repeat } from '@/lib/ipc'
import { FolderOpenIcon } from 'lucide-react'
import { DEFAULT_TIME } from '../constants'
import type { Schedule } from '../types'
import {
  createSchedule,
  defaultScheduleChoice,
  instructionsError,
  pickFolder,
  saveSchedule,
  useRepeatPreview
} from '../utils'
import { RepeatField } from './repeat-field'

const NO_FOLDER = 'none'

type ScheduleDialogProps = {
  schedule: Schedule | null
  onClose: () => void
  onCreated?: (schedule: Schedule) => void
}

export const ScheduleDialog = ({ schedule, onClose, onCreated }: ScheduleDialogProps) => {
  const { t } = useLingui()
  const projects = useWorkspace((state) => state.projects)

  const [name, setName] = useState(schedule?.name ?? '')
  const [description, setDescription] = useState(schedule?.description ?? '')
  const [instructions, setInstructions] = useState<string | null>(schedule ? null : '')
  const [folder, setFolder] = useState<string | null>(schedule?.folder ?? null)
  const [choice, setChoice] = useState<ModelChoice>(() => schedule?.choice ?? defaultScheduleChoice())
  const [repeat, setRepeat] = useState<Repeat>(schedule?.repeat ?? { type: 'daily', ...DEFAULT_TIME })
  const [isSaving, setIsSaving] = useState(false)
  const preview = useRepeatPreview(repeat)

  useEffect(() => {
    if (!schedule) return
    let cancelled = false
    ipc
      .scheduleFiles(schedule.id)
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
  }, [schedule])

  const handlePickFolder = async () => {
    const picked = await pickFolder()
    if (picked) setFolder(picked)
  }

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault()
    if (!canSave || instructions === null) return
    setIsSaving(true)
    const draft = {
      name: name.trim(),
      description: description.trim(),
      folder,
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
      toast.error(t`Could not save the schedule: ${detail}`)
      setIsSaving(false)
    }
  }

  const canSave =
    name.trim() !== '' && description.trim() !== '' && instructions !== null && preview.error === null && !isSaving
  const folderOptions = localProjects(projects).map((project) => ({
    path: project.path,
    label: project.name
  }))
  if (folder && !folderOptions.some((option) => option.path === folder))
    folderOptions.unshift({ path: folder, label: folder })
  return (
    <Dialog open onOpenChange={(open) => (open ? null : onClose())}>
      <DialogContent className='max-h-[90vh] grid-cols-[minmax(0,1fr)] overflow-x-hidden overflow-y-auto sm:max-w-xl'>
        <form onSubmit={(event) => void handleSubmit(event)} className='flex min-w-0 flex-col gap-4'>
          <DialogHeader>
            <DialogTitle>{schedule ? <Trans>Edit schedule</Trans> : <Trans>New schedule</Trans>}</DialogTitle>
            <DialogDescription>
              <Trans>An agent runs the instructions on its own at the set times, as a new thread each time.</Trans>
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
              placeholder={t`What this schedule is for`}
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
              className='max-h-[50vh] min-h-48 min-w-0 font-mono text-xs wrap-anywhere whitespace-pre-wrap'
            />
          </div>

          <div className='flex flex-col gap-1.5'>
            <Label htmlFor='schedule-folder'>
              <Trans>Folder</Trans>
            </Label>
            <div className='flex gap-1.5'>
              <Select
                value={folder ?? NO_FOLDER}
                onValueChange={(value) => setFolder(value === NO_FOLDER ? null : value)}
              >
                <SelectTrigger id='schedule-folder' className='min-w-0 flex-1 text-[13px]'>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent position='popper' align='start'>
                  <SelectGroup>
                    <SelectItem value={NO_FOLDER} className='text-[13px]'>
                      <Trans>None (a new scratch folder each run)</Trans>
                    </SelectItem>
                    {folderOptions.map((option) => (
                      <SelectItem key={option.path} value={option.path} title={option.path} className='text-[13px]'>
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
              <Button type='button' variant='outline' onClick={() => void handlePickFolder()}>
                <FolderOpenIcon />
                <Trans>Choose…</Trans>
              </Button>
            </div>
          </div>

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
    </Dialog>
  )
}
