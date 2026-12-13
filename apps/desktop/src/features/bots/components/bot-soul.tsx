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
import { revealInFinder } from '@/features/files/utils'
import { ComboKeys } from '@/features/shortcuts/components/combo-keys'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { useCommandKeys } from '@/features/shortcuts/store'
import { comboFromEvent } from '@/features/shortcuts/utils'
import { ipc } from '@/lib/ipc'
import type { Bot, BotFile } from '@/lib/ipc'
import { cn } from '@/lib/utils'
import { FolderOpenIcon, RotateCwIcon } from 'lucide-react'
import { openBotInMemory } from '../utils'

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

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented || saveKeys === null || comboFromEvent(event.nativeEvent) !== saveKeys) return
    event.preventDefault()
    void save()
  }

  const openFile = files.find((file) => file.name === open?.name)
  const openName = open?.name ?? ''
  const name = bot.name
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
            <Trans>Soul & memory</Trans>
          </h1>
          <p className='text-[12px] text-muted-foreground'>
            <Trans>Plain Markdown. Every new chat and worker starts from these.</Trans>
          </p>
        </div>
        <ul className='min-h-0 flex-1 overflow-y-auto border-t border-line'>
          {files.map((file) => (
            <li key={file.name}>
              <button
                type='button'
                aria-current={file.name === open?.name || undefined}
                onClick={() => handlePick(file.name)}
                className={cn(
                  'flex w-full flex-col gap-0.5 border-b border-line px-4 py-2.5 text-left focus-ring hover:bg-raise/60',
                  file.name === open?.name && 'bg-raise shadow-[inset_2px_0_0_var(--color-foreground)]'
                )}
              >
                <span className='font-mono text-[12.5px]'>{file.name}</span>
                <span className='truncate text-[12px] text-muted-foreground'>{describe(file)}</span>
              </button>
            </li>
          ))}
        </ul>
        <div className='flex flex-col gap-1.5 border-t border-line px-4 py-3'>
          <span className='label'>
            <Trans>Stored in</Trans>
          </span>
          <span className='font-mono text-[11.5px] break-all text-fg2'>{bot.folder}</span>
          <p className='text-[12px] text-muted-foreground'>
            <Trans>Part of your Memory vault, so the memory curator tidies it like any note.</Trans>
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
              <h2 className='font-mono text-[13px]'>{open.name}</h2>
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
    </div>
  )
}
