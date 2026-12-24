import { plural } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { useEffect, useRef, useState } from 'react'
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
import { useNarrow } from '@/hooks/use-narrow'
import { ipc } from '@/lib/ipc'
import type { Bot, BotFile } from '@/lib/ipc'
import { cn } from '@/lib/utils'
import { ArrowLeftIcon, FolderOpenIcon, PlusIcon, RotateCwIcon, Trash2Icon } from 'lucide-react'
import { FILE_LIST_WIDTH, MIN_FILE_EDITOR_WIDTH } from '../constants'
import { keepFileDraft, saveFileDraft } from '../file-drafts'
import { errorText, removeSkill } from '../setup'
import { SKILLS_MAX, skillFileName, skillOfFile } from '../skills'
import { useBots } from '../store'
import type { FileDraft } from '../types'
import { loadBots, openBotInMemory } from '../utils'
import { CopySkillDialog } from './copy-skill-dialog'
import { DiscardDialog } from './discard-dialog'
import { NewBotSkillDialog } from './new-bot-skill-dialog'
import { Unsaved } from './unsaved'

const SOUL = 'SOUL.md'

const MEMORY = 'MEMORY.md'

const NO_DRAFTS: Readonly<Record<string, FileDraft>> = {}

type Open = { name: string; disk: string; version: number }

export const BotSoul = ({ bot }: { bot: Bot }) => {
  const { t } = useLingui()
  const navigate = useNavigate()
  const saveKeys = useCommandKeys('editor.save')

  const drafts = useBots((state) => state.fileDrafts[bot.id] ?? NO_DRAFTS)
  const openFile = useBots((state) => state.openFile)
  const setFileDraft = useBots((state) => state.setFileDraft)

  const [files, setFiles] = useState<Array<BotFile>>([])
  const [open, setOpen] = useState<Open | null>(null)
  const [isSaving, setIsSaving] = useState(false)
  const [isDiscarding, setIsDiscarding] = useState(false)
  const [adding, setAdding] = useState<'new' | 'copy' | null>(null)
  const [removing, setRemoving] = useState<string | null>(null)
  const [isReading, setIsReading] = useState(false)
  const [ref, isNarrow] = useNarrow(FILE_LIST_WIDTH + MIN_FILE_EDITOR_WIDTH)

  const wanted = useRef<string>(null)

  const isDirty = open !== null && drafts[open.name] !== undefined

  const refreshFiles = () =>
    ipc
      .botsFiles(bot.id)
      .then((listed) => (listed ? setFiles(listed) : loadBots()))
      .catch((error: unknown) => {
        toast.error(t`Could not list its files`, { description: errorText(error) })
      })

  const load = async (name: string) => {
    wanted.current = name
    try {
      const disk = await ipc.botsReadFile(bot.id, name)
      if (wanted.current !== name) return
      setOpen((current) => ({ name, disk, version: (current?.version ?? 0) + 1 }))
      openFile(bot.id, name)
    } catch (error) {
      toast.error(t`Could not open ${name}`, { description: errorText(error) })
    }
  }

  useEffect(() => {
    let isCurrent = true
    const { openFiles, fileDrafts } = useBots.getState()
    const last = openFiles[bot.id] ?? SOUL
    const start = async () => {
      const listed = await ipc.botsFiles(bot.id)
      if (!listed) return loadBots()
      const isThere = listed.some((file) => file.name === last) || fileDrafts[bot.id]?.[last] !== undefined
      const name = isThere ? last : SOUL
      const disk = await ipc.botsReadFile(bot.id, name)
      if (!isCurrent) return
      wanted.current = name
      setFiles(listed)
      setOpen((current) => ({ name, disk, version: (current?.version ?? 0) + 1 }))
    }
    start().catch((error: unknown) => {
      if (isCurrent) toast.error(t`Could not open its files`, { description: errorText(error) })
    })
    return () => {
      isCurrent = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `t` changes with the language, which changes no file.
  }, [bot.id, bot.handle])

  const save = async (force = false) => {
    if (!open || !isDirty) return
    setIsSaving(true)
    try {
      const text = await saveFileDraft(bot.id, open.name, force)
      if (text !== null) setOpen((current) => (current?.name === open.name ? { ...current, disk: text } : current))
      void refreshFiles()
    } catch (error) {
      const reason = errorText(error)
      if (reason.endsWith('changed on disk')) {
        toast.error(t`${reason} since you opened it`, {
          description: t`Overwrite it with your text, or reload to see what changed.`,
          action: { label: t`Overwrite`, onClick: () => void save(true) }
        })
      } else toast.error(t`Could not save`, { description: reason })
    } finally {
      setIsSaving(false)
    }
  }

  const handlePick = (name: string) => {
    setIsReading(true)
    if (name !== open?.name) void load(name)
  }

  const handleReload = () => {
    if (!open) return
    if (isDirty) setIsDiscarding(true)
    else void load(open.name)
  }

  const handleDiscard = () => {
    if (!open) return
    setFileDraft(bot.id, open.name, null)
    void load(open.name)
  }

  const handleAdded = (skill: string) => {
    void refreshFiles()
    handlePick(skillFileName(skill))
  }

  const handleRemove = async () => {
    const skill = removing
    setRemoving(null)
    if (skill === null || !(await removeSkill(bot.id, skill))) return
    setFileDraft(bot.id, skillFileName(skill), null)
    void refreshFiles()
    if (open?.name === skillFileName(skill)) void load(SOUL)
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented || saveKeys === null || comboFromEvent(event.nativeEvent) !== saveKeys) return
    event.preventDefault()
    void save()
  }

  const openedFile = files.find((file) => file.name === open?.name)
  const name = bot.name
  // An edited file someone deleted keeps its row, or the edit could not be reached.
  const lost = Object.keys(drafts).filter((draft) => !files.some((file) => file.name === draft))
  const pages = files.filter((file) => skillOfFile(file.name) === null)
  const skills = files.flatMap((file) => {
    const skill = skillOfFile(file.name)
    return skill === null ? [] : [{ file, skill }]
  })
  const openSkill = openedFile ? skillOfFile(openedFile.name) : null
  const describe = (file: BotFile) => {
    if (file.name === SOUL) return t`Who ${name} is and how it works`
    if (file.name === MEMORY) {
      const lines = plural(file.lines, { one: '# line', other: '# lines' })
      return t`What it has learned · ${lines}`
    }
    return file.title ?? ''
  }
  const row = (file: string) => ({
    isOpen: !isNarrow && file === open?.name,
    isEdited: drafts[file] !== undefined,
    onPick: () => handlePick(file)
  })
  return (
    <div ref={ref} className='flex h-full min-w-0'>
      <div
        className={cn(
          'flex shrink-0 flex-col',
          isNarrow ? 'w-full' : 'w-72 border-r border-line',
          isNarrow && isReading && 'hidden'
        )}
      >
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
            {pages.map((file) => (
              <FileRow key={file.name} title={file.name} detail={describe(file)} {...row(file.name)} />
            ))}
            {lost.map((file) => (
              <FileRow key={file} title={file} detail={t`No longer in its folder`} {...row(file)} />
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
                <FileRow key={file.name} title={skill} detail={file.title ?? ''} {...row(file.name)} />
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
        <div
          className={cn('@container flex min-w-0 flex-1 flex-col', isNarrow && !isReading && 'hidden')}
          onKeyDown={handleKeyDown}
        >
          <header className='flex min-h-14 shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-line px-5 py-2'>
            <div className='flex min-w-0 flex-1 basis-full items-center gap-2 @lg:basis-0'>
              {isNarrow ? (
                <IconTooltip label={t`All files`}>
                  <Button
                    size='icon-sm'
                    variant='ghost'
                    aria-label={t`All files`}
                    className='-ml-2'
                    onClick={() => setIsReading(false)}
                  >
                    <ArrowLeftIcon />
                  </Button>
                </IconTooltip>
              ) : null}
              <div className='flex min-w-0 flex-1 flex-col'>
                <h2 className='truncate font-mono text-[13px]'>{open.name}</h2>
                <span title={openedFile?.path} className='truncate font-mono text-[11px] text-muted-foreground'>
                  {openedFile?.path}
                </span>
              </div>
            </div>
            <span className='flex flex-1 items-center gap-1.5 font-mono text-[11.5px] text-muted-foreground @lg:flex-none'>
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
            <IconTooltip label={isDirty ? t`Discard changes and reload` : t`Reload from disk`}>
              <Button
                size='icon-sm'
                variant='ghost'
                aria-label={isDirty ? t`Discard changes and reload` : t`Reload from disk`}
                onClick={handleReload}
              >
                <RotateCwIcon />
              </Button>
            </IconTooltip>
            {openedFile ? (
              <IconTooltip label={t`Show in Finder`}>
                <Button
                  size='icon-sm'
                  variant='ghost'
                  aria-label={t`Show in Finder`}
                  onClick={() => revealInFinder(openedFile.path)}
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
          <BodyEditor
            key={`${open.name}:${open.version}`}
            initial={drafts[open.name]?.text ?? open.disk}
            label={open.name}
            onChange={(text) => keepFileDraft(bot.id, open.name, open.disk, text)}
          />
        </div>
      ) : (
        <div className={cn('flex-1', isNarrow && 'hidden')} />
      )}
      {isDiscarding && open ? (
        <DiscardDialog name={open.name} onDiscard={handleDiscard} onClose={() => setIsDiscarding(false)} />
      ) : null}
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

type FileRowProps = { title: string; detail: string; isOpen: boolean; isEdited: boolean; onPick: () => void }

const FileRow = ({ title, detail, isOpen, isEdited, onPick }: FileRowProps) => (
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
      <span className='flex items-center gap-2 font-mono text-[12.5px]'>
        <span className='min-w-0 flex-1 truncate'>{title}</span>
        {isEdited ? <Unsaved /> : null}
      </span>
      <span className='truncate text-[12px] text-muted-foreground'>{detail}</span>
    </button>
  </li>
)
