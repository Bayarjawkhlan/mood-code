import { Trans, useLingui } from '@lingui/react/macro'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { BodyEditor } from '@/components/body-editor'
import type { BodyEditorHandle } from '@/components/body-editor'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useCommandKeys } from '@/features/shortcuts/store'
import { comboFromEvent } from '@/features/shortcuts/utils'
import type { MemoryNote, MemoryNoteInput } from '@/lib/ipc'
import { noteLinkCompletion } from '../completion'
import { registerEditor } from '../open-editor'
import { useMemory } from '../store'
import { soulFolder } from '../tree'
import type { FolderId, FolderOption } from '../types'
import { useNoteName } from '../use-note-name'
import { createMemoryNote, saveMemoryNote } from '../utils'

type NoteEditorProps = { note: MemoryNote | null; folder: FolderId; folders: ReadonlyArray<FolderOption> }

const sameInput = (a: MemoryNoteInput, b: MemoryNoteInput) =>
  a.title.trim() === b.title.trim() && a.label.trim() === b.label.trim() && a.body.trim() === b.body.trim()

export const NoteEditor = ({ note, folder, folders }: NoteEditorProps) => {
  const { t } = useLingui()
  const setDraft = useMemory((state) => state.setDraft)
  const saveKeys = useCommandKeys('editor.save')
  const withName = useNoteName()

  const [saved, setSaved] = useState<MemoryNoteInput>(() => ({
    title: note?.title ?? '',
    label: note?.label ?? '',
    body: note?.body ?? ''
  }))
  const [input, setInput] = useState(saved)
  const [folderId, setFolderId] = useState(folder)
  const [isSaving, setIsSaving] = useState(false)
  // The last values, so leaving the editor any other way (picking another note, another page) still saves.
  const pendingRef = useRef<{
    note: MemoryNote | null
    input: MemoryNoteInput
    saved: MemoryNoteInput
    isDirty: boolean
  }>(null)
  const isClosingRef = useRef(false)
  const bodyRef = useRef<BodyEditorHandle>(null)
  // The body on its way to the disk, which a rename can still change before it counts as saved.
  const savingRef = useRef<string>(null)

  const isDirty = !sameInput(input, saved)
  const isEmpty = input.title.trim() === '' && input.body.trim() === ''

  useLayoutEffect(() => {
    pendingRef.current = { note, input, saved, isDirty: isDirty && !(note === null && isEmpty) }
  })

  useEffect(
    () => () => {
      const pending = pendingRef.current
      if (isClosingRef.current || !pending?.isDirty || pending.note === null) return
      void saveMemoryNote(pending.note.path, pending.input, pending.saved.body)
    },
    []
  )

  const editorPath = note?.path ?? `${folderId}/`
  useEffect(
    () =>
      registerEditor({
        path: editorPath,
        texts: () => [
          pendingRef.current?.input.body ?? '',
          pendingRef.current?.saved.body ?? '',
          savingRef.current ?? ''
        ],
        replace: ([body = '', savedBody = '', savingBody = '']) => {
          if (savingRef.current !== null) savingRef.current = savingBody
          setSaved((current) => ({ ...current, body: savedBody }))
          bodyRef.current?.replace(body)
        }
      }),
    [editorPath]
  )

  const save = async () => {
    if (note !== null && !isDirty) return note.path
    const option = folders.find((candidate) => candidate.id === folderId)
    if (note === null && !option) return null
    setIsSaving(true)
    savingRef.current = input.body
    const path = note
      ? await saveMemoryNote(note.path, input, saved.body)
      : option
        ? await createMemoryNote(option, input)
        : null
    setIsSaving(false)
    const body = savingRef.current ?? input.body
    savingRef.current = null
    if (path !== null) setSaved({ ...input, body })
    return path
  }

  const handleSave = async () => {
    const path = await save()
    if (path !== null && note === null) setDraft({ kind: 'edit', path })
  }

  const handleDone = async () => {
    if (note === null && isEmpty) {
      handleCancel()
      return
    }
    const path = await save()
    if (path === null) return
    isClosingRef.current = true
    setDraft(null)
  }

  const handleCancel = () => {
    isClosingRef.current = true
    setDraft(null)
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented) return
    if (event.key === 'Escape') {
      event.preventDefault()
      void handleDone()
      return
    }
    if (saveKeys !== null && comboFromEvent(event.nativeEvent) === saveKeys) {
      event.preventDefault()
      void handleSave()
    }
  }

  const change = (patch: Partial<MemoryNoteInput>) => setInput((current) => ({ ...current, ...patch }))
  const isSoul = note !== null && soulFolder(note.path) !== null
  return (
    <div className='flex h-full min-h-0 flex-col' onKeyDown={handleKeyDown}>
      <header className='flex min-h-14 shrink-0 items-center gap-2 border-b border-line px-6'>
        <h2 className='flex-1 truncate text-[13px] font-medium'>
          {isSoul ? <Trans>Edit soul</Trans> : note ? <Trans>Edit note</Trans> : <Trans>New note</Trans>}
        </h2>
        <Button variant='ghost' size='sm' onClick={handleCancel}>
          <Trans>Cancel</Trans>
        </Button>
        <Button
          size='sm'
          disabled={isSaving || (note === null && input.title.trim() === '')}
          onClick={() => void handleDone()}
        >
          <Trans>Done</Trans>
        </Button>
      </header>
      {isSoul ? (
        <p className='shrink-0 border-b border-line px-6 py-3 text-xs text-pretty text-muted-foreground'>
          <Trans>
            Each heading is a part. Agents update the parts when the core of the project changes, and never touch what
            you write under “From you”.
          </Trans>
        </p>
      ) : (
        <div className='flex shrink-0 flex-col gap-3 border-b border-line px-6 py-3'>
          {note === null ? (
            <label className='flex items-center gap-3 text-xs text-muted-foreground'>
              <span className='w-12 shrink-0'>
                <Trans>Folder</Trans>
              </span>
              <Select value={folderId} onValueChange={setFolderId}>
                <SelectTrigger size='sm' className='w-64 text-[13px]'>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent position='popper' className='max-h-80'>
                  <SelectGroup>
                    {folders.map((option) => (
                      <SelectItem key={option.id} value={option.id} className='text-[13px]'>
                        {option.name}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </label>
          ) : null}
          <label className='flex items-center gap-3 text-xs text-muted-foreground'>
            <span className='w-12 shrink-0'>
              <Trans>Title</Trans>
            </span>
            <Input
              autoFocus={note === null}
              value={input.title}
              onChange={(event) => change({ title: event.target.value })}
              placeholder={t`What the note is about`}
              spellCheck={false}
              autoComplete='off'
              className='h-7 md:text-[13px]'
            />
          </label>
          <label className='flex items-center gap-3 text-xs text-muted-foreground'>
            <span className='w-12 shrink-0'>
              <Trans>Label</Trans>
            </span>
            <Input
              value={input.label}
              onChange={(event) => change({ label: event.target.value })}
              placeholder={t`One line agents read to decide whether to open the note`}
              spellCheck={false}
              autoComplete='off'
              className='h-7 md:text-[13px]'
            />
          </label>
        </div>
      )}
      <BodyEditor
        ref={bodyRef}
        initial={saved.body}
        label={t`Note text`}
        onChange={(body) => change({ body })}
        extension={noteLinkCompletion(
          () => (useMemory.getState().vault?.notes ?? []).map(withName),
          note?.path ?? null
        )}
      />
    </div>
  )
}
