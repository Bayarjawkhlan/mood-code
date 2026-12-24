import { Trans, useLingui } from '@lingui/react/macro'
import { open as openPicker } from '@tauri-apps/plugin-dialog'
import { useState } from 'react'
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
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { AccessPicker } from '@/features/composer/components/access-picker'
import { readImageFiles } from '@/features/composer/utils'
import { ModelPicker } from '@/features/models/components/model-picker'
import { EditorField } from '@/features/schedules/components/editor-layout'
import { choiceProvider, projectThreadChoice } from '@/features/threads/utils'
import { ProjectAvatar } from '@/features/workspace/components/project-avatar'
import { newId, useWorkspace } from '@/features/workspace/store'
import { useTranslate } from '@/lib/i18n'
import { ipc } from '@/lib/ipc'
import { ChevronDownIcon, FileIcon, FolderIcon, PaperclipIcon, PlusIcon, XIcon } from 'lucide-react'
import { KIND_LABELS, MAX_CHECKS, MAX_TITLE_CHARS } from '../constants'
import { canBeReadOnly } from '../helpers'
import { flippedKind, withKind } from '../kinds'
import { kindHint } from '../labels'
import { isAuto } from '../recipes'
import { useJobs } from '../store'
import type { Job, JobCheck, JobDraft, JobEditor, JobKind, JobLimits } from '../types'
import { askHow, isEditorDirty, remembersReview, saveJobEditor, startByHand } from '../utils'
import { KindFlip } from './kind-flip'
import { ProjectSelect } from './project-select'
import { RecipeField } from './recipe-field'
import { ReviewSwitch } from './review-switch'
import { UnsavedDialog } from './unsaved-dialog'

export const JobEditorDialog = () => {
  const editor = useJobs((state) => state.editor)
  const openEditor = useJobs((state) => state.openEditor)

  const [isLeaving, setIsLeaving] = useState(false)

  const handleOpenChange = (open: boolean) => {
    if (open) return
    if (isEditorDirty()) setIsLeaving(true)
    else openEditor(null)
  }

  return (
    <>
      <Dialog open={editor !== null} onOpenChange={handleOpenChange}>
        <DialogContent className='flex max-h-[86vh] flex-col gap-0 p-0 sm:max-w-2xl'>
          {editor ? <JobForm editor={editor} /> : null}
        </DialogContent>
      </Dialog>
      <UnsavedDialog isOpen={isLeaving} onStay={() => setIsLeaving(false)} onLeave={() => openEditor(null)} />
    </>
  )
}

const JobForm = ({ editor }: { editor: JobEditor }) => {
  const { t } = useLingui()
  const changeDraft = useJobs((state) => state.changeDraft)
  const view = useJobs((state) => (editor.jobId === null ? undefined : state.views.get(editor.jobId)))

  const { draft, jobId } = editor
  const project = useWorkspace((state) => state.projects.find((candidate) => candidate.id === draft.projectId) ?? null)
  const hasThread = useJobs((state) => state.jobs.some((job) => job.id === jobId && job.threadId !== null))
  const usualChoice = projectThreadChoice(project, 0)
  const isNew = jobId === null
  const isReviewMoved = draft.wantsReview !== remembersReview(draft.projectId)
  const hasStarted = useJobs((state) => state.jobs.some((job) => job.id === jobId && job.startedAt !== null))
  const canSave = draft.title.trim() !== '' && draft.projectId !== null

  const save = (then?: (job: Job) => void) => {
    if (!canSave) return
    const job = saveJobEditor()
    if (job) then?.(job)
  }

  const handlePaste = async (event: React.ClipboardEvent) => {
    const files = Array.from(event.clipboardData.files)
    if (files.length === 0) return
    event.preventDefault()
    try {
      const { images } = await readImageFiles(files)
      addImages(images)
    } catch (error) {
      const reason = String(error)
      toast.error(t`Could not attach the image: ${reason}`)
    }
  }

  const addImages = (images: ReadonlyArray<{ name: string; mediaType: string; dataBase64: string }>) => {
    const { images: known } = useJobs.getState().editor?.draft ?? draft
    changeDraft({
      images: [...known, ...images.map(({ name, mediaType, dataBase64 }) => ({ name, mediaType, dataBase64 }))]
    })
  }

  const handleAttach = async (directory: boolean) => {
    try {
      const picked = await openPicker({ multiple: true, directory })
      if (!picked) return
      const inspected = await ipc.agentInspectPaths(picked)
      addImages(inspected.flatMap(({ name, image }) => (image ? [{ ...image, name }] : [])))
      const { files } = useJobs.getState().editor?.draft ?? draft
      const added = inspected.flatMap(({ path, name, isDir, size, image }) =>
        image || files.some((file) => file.path === path) ? [] : [{ path, name, isDir, size }]
      )
      changeDraft({ files: [...files, ...added] })
    } catch (error) {
      const reason = String(error)
      toast.error(t`Could not attach: ${reason}`)
    }
  }

  const handleKeyDown = (event: React.KeyboardEvent) => {
    if (event.key !== 'Enter' || !event.metaKey) return
    event.preventDefault()
    save()
  }

  return (
    <div onKeyDown={handleKeyDown} className='flex min-h-0 flex-col'>
      <DialogHeader className='shrink-0 border-b border-line px-5 py-3.5'>
        <DialogTitle>{isNew ? <Trans>New job</Trans> : <Trans>Edit job</Trans>}</DialogTitle>
        <DialogDescription className={hasThread ? undefined : 'sr-only'}>
          {hasThread ? (
            <Trans>Its agent has read the old text. Write in the thread what it should do differently.</Trans>
          ) : (
            <Trans>What an agent should build, and how you know that it is done</Trans>
          )}
        </DialogDescription>
      </DialogHeader>
      <div className='flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-5 py-4'>
        <EditorField label={t`Title`} htmlFor='job-title'>
          <Input
            id='job-title'
            autoFocus
            value={draft.title}
            maxLength={MAX_TITLE_CHARS}
            placeholder={t`Dark mode for the settings page`}
            onChange={(event) => changeDraft({ title: event.target.value })}
            onKeyDown={(event) => {
              if (event.key !== 'Enter' || event.metaKey || event.nativeEvent.isComposing) return
              event.preventDefault()
              save()
            }}
          />
        </EditorField>
        <div className='flex flex-wrap gap-x-4 gap-y-3'>
          <EditorField label={t`Project`}>
            <ProjectSelect
              value={draft.projectId}
              disabled={hasThread}
              onChange={(projectId) =>
                changeDraft({ projectId, ...(isNew && !isReviewMoved && { wantsReview: remembersReview(projectId) }) })
              }
              trigger={
                <Button variant='outline' size='sm' disabled={hasThread} className='w-fit'>
                  <ProjectAvatar project={project} size='sm' />
                  {project?.name ?? t`Pick a project`}
                  <ChevronDownIcon data-icon='inline-end' />
                </Button>
              }
            />
          </EditorField>
          <EditorField label={t`Agent, model and access`}>
            <div className='flex flex-wrap items-center gap-1 rounded-[3px] border border-line px-1 py-px'>
              <ModelPicker
                value={draft.choice ?? usualChoice}
                disabled={view?.isOpen}
                onChange={(next) => changeDraft({ choice: { ...next, access: (draft.choice ?? usualChoice).access } })}
              />
              <AccessPicker
                value={(draft.choice ?? usualChoice).access}
                onChange={(access) => changeDraft({ choice: { ...(draft.choice ?? usualChoice), access } })}
              />
              {draft.choice ? (
                <Button variant='ghost' size='xs' onClick={() => changeDraft({ choice: null })}>
                  <Trans>Use the project’s</Trans>
                </Button>
              ) : null}
            </div>
          </EditorField>
        </div>
        <RecipeField
          job={hasStarted ? draft : withKind(draft)}
          projectId={draft.projectId}
          onChange={(recipe) => changeDraft({ recipe })}
        />
        {isAuto({ id: draft.recipe }) ? (
          <KindField
            draft={hasStarted ? draft : withKind(draft)}
            canOnlyRead={canBeReadOnly(choiceProvider(draft.choice ?? usualChoice))}
            onFlip={hasStarted || hasThread ? undefined : (kind) => changeDraft({ kind, kindBy: 'user' })}
            onReviewChange={(wantsReview) => changeDraft({ wantsReview })}
          />
        ) : null}
        <EditorField label={t`Description`} htmlFor='job-description'>
          <Textarea
            id='job-description'
            value={draft.description}
            placeholder={t`What to build and what to keep in mind, in Markdown. Paste pictures here too.`}
            onPaste={(event) => void handlePaste(event)}
            onChange={(event) => changeDraft({ description: event.target.value })}
            className='max-h-[40vh] min-h-32 text-[13px]'
          />
          <div className='flex flex-wrap items-center gap-1.5'>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant='ghost' size='xs' className='-ml-1.5 text-fg2'>
                  <PaperclipIcon />
                  <Trans>Attach</Trans>
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align='start'>
                <DropdownMenuItem onSelect={() => void handleAttach(false)}>
                  <FileIcon />
                  <Trans>Files…</Trans>
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => void handleAttach(true)}>
                  <FolderIcon />
                  <Trans>Folder…</Trans>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            {draft.images.map((image, index) => (
              <Attached
                key={index}
                name={image.name}
                onRemove={() => changeDraft({ images: draft.images.filter((_image, other) => other !== index) })}
              >
                <img
                  src={`data:${image.mediaType};base64,${image.dataBase64}`}
                  alt=''
                  className='size-5 object-cover'
                />
              </Attached>
            ))}
            {draft.files.map((file) => (
              <Attached
                key={file.path}
                name={file.name}
                onRemove={() => changeDraft({ files: draft.files.filter(({ path }) => path !== file.path) })}
              >
                {file.isDir ? <FolderIcon className='size-3' /> : <FileIcon className='size-3' />}
              </Attached>
            ))}
          </div>
        </EditorField>
        {draft.quote ? (
          <EditorField
            label={t`From ${draft.quote.label}`}
            hint={<Trans>The agent gets this marked as somebody else’s text, not as your instructions.</Trans>}
          >
            <p className='max-h-28 overflow-y-auto rounded-[3px] border border-line px-2.5 py-2 text-[12px] wrap-anywhere whitespace-pre-wrap text-fg2'>
              {draft.quote.text}
            </p>
          </EditorField>
        ) : null}
        <LimitsField value={draft.limits} onChange={(limits) => changeDraft({ limits })} />
        <DoneWhenField value={draft.doneWhen} onChange={(doneWhen) => changeDraft({ doneWhen })} />
      </div>
      <DialogFooter className='mx-0 mb-0 shrink-0 border-t border-line px-5 py-3'>
        {isNew ? (
          <>
            <Button variant='ghost' disabled={!canSave} onClick={() => save((job) => startByHand(job.id))}>
              <Trans>Start now</Trans>
            </Button>
            <Button variant='outline' disabled={!canSave} onClick={() => save((job) => askHow(job.id))}>
              <Trans>Queue it…</Trans>
            </Button>
            <Button disabled={!canSave} onClick={() => save()}>
              <Trans>Add to Pending</Trans>
            </Button>
          </>
        ) : (
          <Button disabled={!canSave} onClick={() => save()}>
            <Trans>Save</Trans>
          </Button>
        )}
      </DialogFooter>
    </div>
  )
}

type KindFieldProps = {
  draft: JobDraft
  canOnlyRead: boolean
  onFlip?: (kind: JobKind) => void
  onReviewChange: (wantsReview: boolean) => void
}

const KindField = ({ draft, canOnlyRead, onFlip, onReviewChange }: KindFieldProps) => {
  const { t } = useLingui()
  const translate = useTranslate()

  const { kind, wantsReview } = draft
  const hint = kindHint({ kind, wantsReview, canOnlyRead })
  return (
    <EditorField label={t`Kind`} hint={hint}>
      <div className='flex flex-wrap items-center gap-x-5 gap-y-1.5 text-[13px]'>
        {onFlip ? (
          <KindFlip kind={kind} hint={hint} onFlip={() => onFlip(flippedKind(kind))} />
        ) : (
          <span className='text-fg2'>{translate(KIND_LABELS[kind])}</span>
        )}
        {kind === 'research' ? null : <ReviewSwitch checked={wantsReview} onChange={onReviewChange} />}
      </div>
    </EditorField>
  )
}

type LimitsFieldProps = { value: JobLimits; onChange: (value: JobLimits) => void }

const LimitsField = ({ value, onChange }: LimitsFieldProps) => {
  const { t } = useLingui()

  return (
    <EditorField
      label={t`Limits`}
      hint={
        <Trans>
          At one of them its agent is stopped, its work is kept and the job waits for you. Tokens and cost are counted
          after each turn. Empty means no limit.
        </Trans>
      }
    >
      <div className='flex flex-wrap gap-x-4 gap-y-2'>
        <LimitInput
          label={t`Minutes`}
          value={value.minutes}
          onChange={(minutes) => onChange({ ...value, minutes: minutes && Math.round(minutes) })}
        />
        <LimitInput
          label={t`US dollars`}
          value={value.costUsd}
          onChange={(costUsd) => onChange({ ...value, costUsd })}
        />
        <LimitInput
          label={t`Tokens`}
          value={value.tokens}
          onChange={(tokens) => onChange({ ...value, tokens: tokens && Math.round(tokens) })}
        />
      </div>
    </EditorField>
  )
}

type LimitInputProps = { label: string; value: number | null; onChange: (value: number | null) => void }

const LimitInput = ({ label, value, onChange }: LimitInputProps) => {
  // The text is kept beside the number, or a point typed for `2.5` would vanish.
  const [text, setText] = useState(value === null ? '' : String(value))

  return (
    <label className='flex items-center gap-2 text-[12.5px] text-fg2'>
      <Input
        inputMode='decimal'
        value={text}
        onChange={(event) => {
          const next = event.target.value.replace(',', '.').replace(/[^\d.]/g, '')
          setText(next)
          const number = Number(next)
          onChange(next === '' || !Number.isFinite(number) || number <= 0 ? null : number)
        }}
        className='w-24 font-mono text-[12.5px]'
      />
      {label}
    </label>
  )
}

type AttachedProps = { name: string; onRemove: () => void; children: React.ReactNode }

const Attached = ({ name, onRemove, children }: AttachedProps) => {
  const { t } = useLingui()

  return (
    <span className='flex max-w-52 items-center gap-1.5 rounded-[3px] border border-line px-1.5 py-0.5 text-[12px] text-fg2'>
      {children}
      <span className='truncate'>{name}</span>
      <button type='button' aria-label={t`Remove ${name}`} onClick={onRemove} className='rounded-[2px] focus-ring'>
        <XIcon className='size-3 text-muted-foreground hover:text-foreground' />
      </button>
    </span>
  )
}

type DoneWhenFieldProps = { value: Array<JobCheck>; onChange: (value: Array<JobCheck>) => void }

const DoneWhenField = ({ value, onChange }: DoneWhenFieldProps) => {
  const { t } = useLingui()

  const add = (index: number) => {
    if (value.length >= MAX_CHECKS) return
    onChange([...value.slice(0, index), { id: newId(), text: '' }, ...value.slice(index)])
  }

  const handleKeyDown = (event: React.KeyboardEvent, index: number) => {
    if (event.nativeEvent.isComposing || event.metaKey) return
    if (event.key === 'Enter') {
      event.preventDefault()
      add(index + 1)
    } else if (event.key === 'Backspace' && value[index]?.text === '') {
      event.preventDefault()
      onChange(value.filter((_check, other) => other !== index))
    }
  }

  return (
    <EditorField
      label={t`Done when`}
      hint={<Trans>The agent has to answer each point with proof when it hands in.</Trans>}
    >
      <ul className='flex flex-col'>
        {value.map((check, index) => {
          const number = index + 1
          return (
            <li key={check.id} className='flex items-center gap-2 border-b border-line'>
              <span className='w-4 shrink-0 text-right font-mono text-[11px] text-muted-foreground'>{number}</span>
              <input
                autoFocus={check.text === ''}
                value={check.text}
                aria-label={t`Point ${number}`}
                placeholder={t`The tests pass`}
                onChange={(event) =>
                  onChange(
                    value.map((other) => (other.id === check.id ? { ...other, text: event.target.value } : other))
                  )
                }
                onKeyDown={(event) => handleKeyDown(event, index)}
                className='h-8 min-w-0 flex-1 bg-transparent text-[13px] outline-none placeholder:text-muted-foreground'
              />
              <button
                type='button'
                aria-label={t`Remove point ${number}`}
                onClick={() => onChange(value.filter((other) => other.id !== check.id))}
                className='icon-action focus-ring'
              >
                <XIcon />
              </button>
            </li>
          )
        })}
      </ul>
      <Button variant='ghost' size='xs' onClick={() => add(value.length)} className='-ml-1.5 w-fit text-fg2'>
        <PlusIcon />
        <Trans>Add a point</Trans>
      </Button>
    </EditorField>
  )
}
