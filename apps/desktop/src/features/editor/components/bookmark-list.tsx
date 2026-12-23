import { Trans, useLingui } from '@lingui/react/macro'
import { useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Command, CommandGroup, CommandInput, CommandItem, CommandList, CommandShortcut } from '@/components/ui/command'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { FileIcon } from '@/features/files/components/file-icon'
import { baseName } from '@/features/files/paths'
import { useCommandKeys } from '@/features/shortcuts/store'
import { formatCombo } from '@/features/shortcuts/utils'
import { XIcon } from 'lucide-react'
import { revealInFile } from '../buffers'
// Registers the commands and moves bookmarks with their text; nothing else imports it.
import '../comfort-commands'
import { useEditor } from '../store'
import { displayPath } from '../utils'

const valueOf = (path: string, line: number) => `${path}:${line}`

export const BookmarkList = () => {
  const { t } = useLingui()
  const isOpen = useEditor((state) => state.bookmarksOpen)
  const bookmarks = useEditor((state) => state.bookmarks)
  const setOpen = useEditor((state) => state.setBookmarksOpen)
  const setBookmarks = useEditor((state) => state.setBookmarks)

  const toggleKeys = useCommandKeys('editor.toggleBookmark')

  // Runs once the dialog is gone, which would otherwise hand the focus back to where it was.
  const chosenRef = useRef<(() => void) | null>(null)
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState('')

  const shortcut = toggleKeys && formatCombo(toggleKeys)
  const files = Object.entries(bookmarks)
    .map(([path, marks]) => ({ path, name: baseName(path), folder: displayPath(path), marks }))
    .toSorted((a, b) => a.name.localeCompare(b.name) || a.path.localeCompare(b.path))
  const needle = query.trim().toLowerCase()
  const shown = files
    .map((file) => ({
      ...file,
      marks: file.marks.filter(({ text }) => `${file.folder} ${text}`.toLowerCase().includes(needle))
    }))
    .filter(({ marks }) => marks.length > 0)

  const handleOpenChange = (open: boolean) => {
    if (!open) setQuery('')
    setOpen(open)
  }

  const handleChoose = (path: string, line: number) => {
    chosenRef.current = () =>
      revealInFile(path, { line, column: 0, length: 0 }, { isPreview: path === useEditor.getState().activePath })
    handleOpenChange(false)
  }

  const remove = (path: string, line: number) =>
    setBookmarks(
      path,
      (bookmarks[path] ?? []).filter((bookmark) => bookmark.line !== line)
    )

  const handleKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Backspace' || !event.metaKey) return
    const rows = shown.flatMap(({ path, marks }) => marks.map(({ line }) => ({ path, line })))
    const index = rows.findIndex(({ path, line }) => valueOf(path, line) === selected)
    const row = rows[index]
    if (!row) return
    event.preventDefault()
    remove(row.path, row.line)
    const next = rows[index + 1] ?? rows[index - 1]
    setSelected(next ? valueOf(next.path, next.line) : '')
  }

  return (
    <Dialog open={isOpen} onOpenChange={handleOpenChange}>
      <DialogHeader className='sr-only'>
        <DialogTitle>{t`Bookmarks`}</DialogTitle>
        <DialogDescription>{t`The lines you marked, in every file`}</DialogDescription>
      </DialogHeader>
      <DialogContent
        showCloseButton={false}
        onCloseAutoFocus={(event) => {
          const action = chosenRef.current
          chosenRef.current = null
          if (!action) return
          event.preventDefault()
          action()
        }}
        className='top-1/3 translate-y-0 overflow-hidden p-0 sm:max-w-xl'
      >
        <Command shouldFilter={false} value={selected} onValueChange={setSelected} onKeyDown={handleKeyDown}>
          <CommandInput
            aria-label={t`Search bookmarks`}
            placeholder={t`Search bookmarks`}
            value={query}
            onValueChange={setQuery}
          />
          <CommandList className='max-h-96'>
            {shown.length === 0 ? (
              <p role='status' className='px-4 py-6 text-center text-sm text-muted-foreground'>
                {files.length === 0 ? (
                  shortcut ? (
                    <Trans>No bookmarks yet. Set one on a line with {shortcut}.</Trans>
                  ) : (
                    <Trans>No bookmarks yet.</Trans>
                  )
                ) : (
                  <Trans>No bookmarks found.</Trans>
                )}
              </p>
            ) : null}
            {shown.map(({ path, name, folder, marks }) => (
              <CommandGroup key={path} heading={folder}>
                {marks.map(({ line, text }) => (
                  <CommandItem
                    key={line}
                    value={valueOf(path, line)}
                    title={`${folder}:${line}`}
                    onSelect={() => handleChoose(path, line)}
                    className='group/bookmark'
                  >
                    <FileIcon name={name} />
                    <span className='min-w-0 flex-1 truncate font-mono text-[12.5px]'>
                      {text || <Trans>Empty line</Trans>}
                    </span>
                    <CommandShortcut className='font-mono tracking-normal tabular-nums'>{line}</CommandShortcut>
                    <Button
                      variant='ghost'
                      size='icon-xs'
                      tabIndex={-1}
                      title='⌘⌫'
                      aria-label={t`Remove the bookmark on line ${line}`}
                      onClick={(event) => {
                        event.stopPropagation()
                        remove(path, line)
                      }}
                      className='-my-1 text-muted-foreground opacity-0 group-hover/bookmark:opacity-100 group-data-[selected=true]/bookmark:opacity-100'
                    >
                      <XIcon />
                    </Button>
                  </CommandItem>
                ))}
              </CommandGroup>
            ))}
          </CommandList>
        </Command>
      </DialogContent>
    </Dialog>
  )
}
