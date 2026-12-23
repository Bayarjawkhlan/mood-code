import { plural } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { useEffect, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { toast } from 'sonner'
import { BodyEditor } from '@/components/body-editor'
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
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { revealInFinder } from '@/features/files/utils'
import { ComboKeys } from '@/features/shortcuts/components/combo-keys'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { useCommandKeys } from '@/features/shortcuts/store'
import { comboFromEvent } from '@/features/shortcuts/utils'
import { ipc } from '@/lib/ipc'
import type { Bot, BotFile } from '@/lib/ipc'
import { cn } from '@/lib/utils'
import { FolderOpenIcon, PlusIcon, RotateCwIcon, Trash2Icon } from 'lucide-react'
import { removeSkill } from '../setup'
import { SKILLS_MAX, skillFileName, skillOfFile } from '../skills'
import { openBotInMemory } from '../utils'
import { CopySkillDialog } from './copy-skill-dialog'
import { NewBotSkillDialog } from './new-bot-skill-dialog'

const SOUL = 'SOUL.md'

const MEMORY = 'MEMORY.md'

type Open = { name: string; base: string; version: number }

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

export const BotSoul = ({ bot }: { bot: Bot }) => {
  const { t } = useLingui()
  const navigate = useNavigate()
  const saveKeys = useCommandKeys('editor.save')

  const [files, setFiles] = useState<Array<BotFile>>([])
  const [open, setOpen] = useState<Open | null>(null)
  const [draft, setDraft] = useState('')
  const [isSaving, setIsSaving] = useState(false)
  const [leavingTo, setLeavingTo] = useState<string | null>(null)
  const [adding, setAdding] = useState<'new' | 'copy' | null>(null)
  const [removing, setRemoving] = useState<string | null>(null)

  const isDirty = open !== null && draft !== open.base

  const refreshFiles = () =>
    ipc
      .botsFiles(bot.id)
      .then(setFiles)
      .catch((error: unknown) => console.error('Could not list the bot files', error))

  const load = async (name: string) => {
    try {
      const text = await ipc.botsReadFile(bot.id, name)
      setOpen((current) => ({ name, base: text, version: (current?.version ?? 0) + 1 }))
      setDraft(text)
    } catch (error) {
      toast.error(t`Could not open ${name}`, { description: errorText(error) })
    }
  }

  useEffect(() => {
    let isCurrent = true
    void ipc
      .botsFiles(bot.id)
      .then((listed) => {
        if (isCurrent) setFiles(listed)
      })
      .catch((error: unknown) => console.error('Could not list the bot files', error))
    void ipc
      .botsReadFile(bot.id, SOUL)
      .then((text) => {
        if (!isCurrent) return
        setOpen({ name: SOUL, base: text, version: 1 })
        setDraft(text)
      })
      .catch((error: unknown) => console.error('Could not read SOUL.md', error))
    return () => {
      isCurrent = false
    }
  }, [bot.id, bot.handle])

  const save = async (force = false) => {
    if (!open || !isDirty) return true
    setIsSaving(true)
    try {
      await ipc.botsWriteFile(bot.id, open.name, draft, force ? null : open.base)
      setOpen({ ...open, base: draft })
      void refreshFiles()
      return true
    } catch (error) {
      const reason = errorText(error)
      if (reason.endsWith('changed on disk')) {
        toast.error(t`${reason} since you opened it`, {
          description: t`Overwrite it with your text, or reload to see what changed.`,
          action: { label: t`Overwrite`, onClick: () => void save(true) }
        })
      } else toast.error(t`Could not save`, { description: reason })
      return false
    } finally {
      setIsSaving(false)
    }
  }

  const handlePick = (name: string) => {
    if (name === open?.name) return
    if (isDirty) setLeavingTo(name)
    else void load(name)
  }

  const handleLeave = async (keep: 'save' | 'discard') => {
    const target = leavingTo
    setLeavingTo(null)
    if (target === null) return
    if (keep === 'save' && !(await save())) return
    void load(target)
  }

  const handleAdded = (skill: string) => {
    void refreshFiles()
    handlePick(skillFileName(skill))
  }

  const handleRemove = async () => {
    const skill = removing
    setRemoving(null)
    if (skill === null || !(await removeSkill(bot.id, skill))) return
    void refreshFiles()
    if (open?.name === skillFileName(skill)) void load(SOUL)
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented || saveKeys === null || comboFromEvent(event.nativeEvent) !== saveKeys) return
    event.preventDefault()
    void save()
  }

  const openFile = files.find((file) => file.name === open?.name)
  const openName = open?.name ?? ''
  const name = bot.name
  const skills = files.flatMap((file) => {
    const skill = skillOfFile(file.name)
    return skill === null ? [] : [{ file, skill }]
  })
  const openSkill = open ? skillOfFile(open.name) : null
  const describe = (file: BotFile) => {
    if (file.name === SOUL) return t`Who ${name} is and how it works`
    if (file.name === MEMORY) {
      const lines = plural(file.lines, { one: '# line', other: '# lines' })
      return t`What it has learned · ${lines}`
    }
    return file.title ?? ''
  }
  return (
    <div className='flex h-full min-w-0'>
      <div className='flex w-72 shrink-0 flex-col border-r border-line'>
        <div className='flex flex-col gap-1 px-4 py-4'>
          <h1 className='text-[13.5px] font-medium'>
            <Trans>Soul, memory and skills</Trans>
          </h1>
          <p className='text-[12px] text-muted-foreground'>
            <Trans>Plain Markdown. Every new chat and worker starts from these.</Trans>
          </p>
        </div>
        <div className='min-h-0 flex-1 overflow-y-auto border-t border-line'>
          <ul>
            {files
              .filter((file) => skillOfFile(file.name) === null)
              .map((file) => (
                <FileRow
                  key={file.name}
                  title={file.name}
                  detail={describe(file)}
                  isOpen={file.name === open?.name}
                  onPick={() => handlePick(file.name)}
                />
              ))}
          </ul>
          <div className='flex items-center justify-between gap-2 border-b border-line py-1.5 pr-2 pl-4'>
            <h2 className='label'>
              <Trans>Skills</Trans>
            </h2>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size='sm' variant='ghost'>
                  <PlusIcon data-icon='inline-start' />
                  <Trans>Add</Trans>
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align='end'>
                <DropdownMenuGroup>
                  <DropdownMenuItem onSelect={() => setAdding('new')}>
                    <Trans>New skill…</Trans>
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => setAdding('copy')}>
                    <Trans>Copy from Agent Hub…</Trans>
                  </DropdownMenuItem>
                </DropdownMenuGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
          {skills.length === 0 ? (
            <p className='px-4 py-3 text-[12px] text-muted-foreground'>
              <Trans>None yet. A skill is a page of steps for one kind of work.</Trans>
            </p>
          ) : (
            <ul>
              {skills.map(({ file, skill }) => (
                <FileRow
                  key={file.name}
                  title={skill}
                  detail={file.title ?? ''}
                  isOpen={file.name === open?.name}
                  onPick={() => handlePick(file.name)}
                />
              ))}
            </ul>
          )}
        </div>
        <div className='flex flex-col gap-1.5 border-t border-line px-4 py-3'>
          <span className='label'>
            <Trans>Stored in</Trans>
          </span>
          <span className='font-mono text-[11.5px] break-all text-fg2'>{bot.folder}</span>
          <p className='text-[12px] text-muted-foreground'>
            <Trans>
              Part of your Memory vault. The memory curator tidies the soul and memory like any note, never the skills.
            </Trans>
          </p>
          <Button size='sm' variant='secondary' className='w-fit' onClick={() => openBotInMemory(navigate)}>
            <Trans>Open in Memory</Trans>
          </Button>
        </div>
      </div>
      {open ? (
        <div className='flex min-w-0 flex-1 flex-col' onKeyDown={handleKeyDown}>
          <header className='flex min-h-14 shrink-0 items-center gap-3 border-b border-line px-5'>
            <div className='flex min-w-0 flex-1 flex-col'>
              <h2 className='truncate font-mono text-[13px]'>{open.name}</h2>
              <span className='truncate font-mono text-[11px] text-muted-foreground'>{openFile?.path}</span>
            </div>
            <span className='flex items-center gap-1.5 font-mono text-[11.5px] text-muted-foreground'>
              {isDirty ? (
                <>
                  <span aria-hidden className='size-1.5 rounded-full bg-warn' />
                  <span className='text-warn'>
                    <Trans>Edited</Trans>
                  </span>
                  {saveKeys ? <ComboKeys combo={saveKeys} /> : null}
                </>
              ) : (
                <Trans>Saved</Trans>
              )}
            </span>
            <IconTooltip label={t`Reload from disk`}>
              <Button
                size='icon-sm'
                variant='ghost'
                aria-label={t`Reload from disk`}
                onClick={() => void load(open.name)}
              >
                <RotateCwIcon />
              </Button>
            </IconTooltip>
            {openFile ? (
              <IconTooltip label={t`Show in Finder`}>
                <Button
                  size='icon-sm'
                  variant='ghost'
                  aria-label={t`Show in Finder`}
                  onClick={() => revealInFinder(openFile.path)}
                >
                  <FolderOpenIcon />
                </Button>
              </IconTooltip>
            ) : null}
            {openSkill === null ? null : (
              <IconTooltip label={t`Remove skill`}>
                <Button
                  size='icon-sm'
                  variant='ghost'
                  aria-label={t`Remove skill`}
                  onClick={() => setRemoving(openSkill)}
                >
                  <Trash2Icon />
                </Button>
              </IconTooltip>
            )}
            <Button
              size='sm'
              variant={isDirty ? 'default' : 'secondary'}
              disabled={!isDirty || isSaving}
              onClick={() => void save()}
            >
              <Trans>Save</Trans>
            </Button>
          </header>
          <BodyEditor key={`${open.name}:${open.version}`} initial={open.base} label={open.name} onChange={setDraft} />
        </div>
      ) : (
        <div className='flex-1' />
      )}
      <AlertDialog open={leavingTo !== null} onOpenChange={(isOpen) => (isOpen ? null : setLeavingTo(null))}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              <Trans>Save your changes to {openName}?</Trans>
            </AlertDialogTitle>
            <AlertDialogDescription>
              <Trans>Discarding loses the edits you made since the last save.</Trans>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>
              <Trans>Cancel</Trans>
            </AlertDialogCancel>
            <AlertDialogAction variant='outline' onClick={() => void handleLeave('discard')}>
              <Trans>Discard</Trans>
            </AlertDialogAction>
            <AlertDialogAction onClick={() => void handleLeave('save')}>
              <Trans>Save</Trans>
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog open={removing !== null} onOpenChange={(isOpen) => (isOpen ? null : setRemoving(null))}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              <Trans>Remove the skill {removing}?</Trans>
            </AlertDialogTitle>
            <AlertDialogDescription>
              <Trans>Its folder goes to the Trash. New turns no longer see it.</Trans>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>
              <Trans>Cancel</Trans>
            </AlertDialogCancel>
            <AlertDialogAction variant='destructive' onClick={() => void handleRemove()}>
              <Trans>Remove</Trans>
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {adding === 'new' ? (
        <NewBotSkillDialog
          botId={bot.id}
          isFull={skills.length >= SKILLS_MAX}
          onAdded={handleAdded}
          onClose={() => setAdding(null)}
        />
      ) : null}
      {adding === 'copy' ? (
        <CopySkillDialog
          botId={bot.id}
          taken={skills.map(({ skill }) => skill)}
          onAdded={handleAdded}
          onClose={() => setAdding(null)}
        />
      ) : null}
    </div>
  )
}

type FileRowProps = { title: string; detail: string; isOpen: boolean; onPick: () => void }

const FileRow = ({ title, detail, isOpen, onPick }: FileRowProps) => (
  <li>
    <button
      type='button'
      aria-current={isOpen || undefined}
      onClick={onPick}
      className={cn(
        'flex w-full flex-col gap-0.5 border-b border-line px-4 py-2.5 text-left focus-ring hover:bg-raise/60',
        isOpen && 'bg-raise shadow-[inset_2px_0_0_var(--color-foreground)]'
      )}
    >
      <span className='truncate font-mono text-[12.5px]'>{title}</span>
      <span className='truncate text-[12px] text-muted-foreground'>{detail}</span>
    </button>
  </li>
)
