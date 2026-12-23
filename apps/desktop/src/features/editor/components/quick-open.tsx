import { Trans, useLingui } from '@lingui/react/macro'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Command, CommandGroup, CommandInput, CommandItem, CommandList, CommandShortcut } from '@/components/ui/command'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Spinner } from '@/components/ui/spinner'
import { NOT_ON_REMOTE } from '@/features/environments/constants'
import { FileIcon } from '@/features/files/components/file-icon'
import { baseName, isInside, joinPath, relativeTo } from '@/features/files/paths'
import { parseGoTo, rankedFiles, rankedNames } from '@/features/navigation/go-to'
import { useProjectSymbols } from '@/features/navigation/project-symbols'
import type { ProjectSymbol } from '@/features/navigation/project-symbols'
// These register commands and follow the cursor; nothing else imports them.
import '@/features/git-editor/commands'
import '@/features/navigation/places'
import '@/features/navigation/places-list'
import { SymbolIcon } from '@/features/symbols/components/symbol-icon'
import { useSymbols } from '@/features/symbols/store'
import type { FlatSymbol } from '@/features/symbols/types'
import { flatten, placeOf } from '@/features/symbols/utils'
import { useActiveLocation } from '@/features/workspace/utils'
import { useTranslate } from '@/lib/i18n'
import { ipc } from '@/lib/ipc'
import { revealInFile } from '../buffers'
import { useEditor } from '../store'
import type { EditorReveal } from '../types'

const MAX_FILES = 60
const MAX_SYMBOLS = 300

// The file in front keeps its preview mark; any other one opens to stay.
const reveal = (path: string, place: EditorReveal) =>
  revealInFile(path, place, { isPreview: path === useEditor.getState().activePath })

const Note = ({ children }: { children: ReactNode }) => (
  <p
    role='status'
    className='flex items-center justify-center gap-2 px-4 py-6 text-center text-sm text-muted-foreground'
  >
    {children}
  </p>
)

const Hint = ({ children }: { children: ReactNode }) => (
  <CommandShortcut className='min-w-0 truncate pl-3 tracking-normal'>{children}</CommandShortcut>
)

const FileItem = ({ path, onChoose }: { path: string; onChoose: () => void }) => {
  const name = baseName(path)
  return (
    <CommandItem value={path} title={path} onSelect={onChoose}>
      <FileIcon name={name} />
      <span className='max-w-[70%] shrink-0 truncate'>{name}</span>
      <span className='min-w-0 truncate text-xs text-muted-foreground'>{path.slice(0, -name.length - 1)}</span>
    </CommandItem>
  )
}

const FileSymbolItem = ({ item, line, onChoose }: { item: FlatSymbol; line: number; onChoose: () => void }) => (
  <CommandItem value={item.id} onSelect={onChoose}>
    <span aria-hidden style={{ width: item.depth * 12 }} className='-mr-2 shrink-0' />
    <SymbolIcon kind={item.symbol.kind} />
    <span className='min-w-0 truncate'>{item.symbol.name}</span>
    <Hint>{line}</Hint>
  </CommandItem>
)

const ProjectSymbolItem = ({
  symbol,
  root,
  onChoose
}: {
  symbol: ProjectSymbol
  root: string
  onChoose: () => void
}) => {
  const path = relativeTo(root, symbol.path)
  return (
    <CommandItem value={symbolValue(symbol)} title={`${path}:${symbol.line}`} onSelect={onChoose}>
      <SymbolIcon kind={symbol.kind} />
      <span className='max-w-[60%] shrink-0 truncate'>{symbol.name}</span>
      {symbol.container ? (
        <span className='min-w-0 truncate text-xs text-muted-foreground'>{symbol.container}</span>
      ) : null}
      <Hint>
        {baseName(path)}:{symbol.line}
      </Hint>
    </CommandItem>
  )
}

const symbolValue = ({ path, line, column }: ProjectSymbol) => `${path}:${line}:${column}`

type ProjectSymbolsProps = {
  root: string
  query: string
  onChoose: (symbol: ProjectSymbol) => void
  onListed: (first: string) => void
}

const ProjectSymbols = ({ root, query, onChoose, onListed }: ProjectSymbolsProps) => {
  const { symbols, total, status } = useProjectSymbols(root, query)
  const first = symbols[0] ? symbolValue(symbols[0]) : ''

  // The list comes after the key that asked for it, when cmdk has already looked for a first row to select.
  useEffect(() => onListed(first), [first, onListed])

  if (status === 'searching') {
    return (
      <Note>
        <Spinner className='size-3.5' />
        <Trans>Looking through the project…</Trans>
      </Note>
    )
  }
  if (symbols.length === 0) {
    return (
      <Note>
        {status === 'failed' ? <Trans>The project could not be read.</Trans> : <Trans>No symbols found.</Trans>}
      </Note>
    )
  }
  return (
    <>
      <CommandGroup>
        {symbols.slice(0, MAX_SYMBOLS).map((symbol) => (
          <ProjectSymbolItem key={symbolValue(symbol)} symbol={symbol} root={root} onChoose={() => onChoose(symbol)} />
        ))}
      </CommandGroup>
      {total > symbols.length ? (
        <p className='px-3 pb-2 text-xs text-muted-foreground'>
          <Trans>Type more to see the rest.</Trans>
        </p>
      ) : null}
    </>
  )
}

export const QuickOpen = () => {
  const { t } = useLingui()
  const translate = useTranslate()
  const isOpen = useEditor((state) => state.quickOpen)
  const query = useEditor((state) => state.quickOpenQuery)
  const recent = useEditor((state) => state.recent)
  const activePath = useEditor((state) => state.activePath)
  const setOpen = useEditor((state) => state.setQuickOpen)
  const setQuery = useEditor((state) => state.setQuickOpenQuery)
  const openFile = useEditor((state) => state.openFile)
  const fileSymbols = useSymbols((state) => (activePath === null ? undefined : state.byPath[activePath]))
  const location = useActiveLocation()

  // What was chosen runs once the dialog is gone, which would otherwise hand the focus back to where it was.
  const chosenRef = useRef<(() => void) | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const [selected, setSelected] = useState('')
  const [files, setFiles] = useState<ReadonlyArray<string>>([])

  const isRemote = location?.environmentId !== undefined
  const root = location && !isRemote ? location.root : null
  const goTo = parseGoTo(query)

  useEffect(() => {
    if (!isOpen || root === null) return
    ipc.listFiles(root).then(setFiles, () => setFiles([]))
  }, [isOpen, root])

  const flat = useMemo(() => flatten(fileSymbols?.symbols ?? []), [fileSymbols])

  const choose = (action: () => void) => {
    chosenRef.current = action
    setOpen(false)
  }

  const chooseFile = (relative: string) => {
    if (root === null) return
    const path = joinPath(root, relative)
    const place = goTo.mode === 'files' ? goTo.place : null
    choose(() => {
      if (place) reveal(path, { line: place.line, column: place.column - 1, length: 0 })
      else openFile(path)
    })
  }

  const chooseSymbol = ({ symbol }: FlatSymbol) => {
    if (activePath === null || !fileSymbols) return
    const place = placeOf(fileSymbols.doc, symbol)
    choose(() => reveal(activePath, place))
  }

  const chooseProjectSymbol = ({ path, line, column, length }: ProjectSymbol) =>
    choose(() => reveal(path, { line, column, length }))

  const projectList = (text: string) => {
    if (isRemote) return <Note>{translate(NOT_ON_REMOTE)}</Note>
    if (root === null) {
      return (
        <Note>
          <Trans>Open a project first</Trans>
        </Note>
      )
    }
    return <ProjectSymbols root={root} query={text} onChoose={chooseProjectSymbol} onListed={setSelected} />
  }

  const symbolList = (text: string) => {
    if (!fileSymbols) {
      return (
        <Note>
          <Trans>Open a file first</Trans>
        </Note>
      )
    }
    const items = text
      ? rankedNames(
          flat.map((item) => ({ ...item, name: item.symbol.name })),
          text
        )
      : flat
    if (items.length === 0) {
      return (
        <Note>
          <Trans>No symbols found.</Trans>
        </Note>
      )
    }
    return (
      <CommandGroup>
        {items.slice(0, MAX_SYMBOLS).map((item) => (
          <FileSymbolItem
            key={item.id}
            item={text ? { ...item, depth: 0 } : item}
            line={fileSymbols.doc.lineAt(item.symbol.nameFrom).number}
            onChoose={() => chooseSymbol(item)}
          />
        ))}
      </CommandGroup>
    )
  }

  const lineList = () => {
    const place = goTo.mode === 'line' ? goTo.place : null
    const name = activePath === null ? '' : baseName(activePath)
    if (activePath === null) {
      return (
        <Note>
          <Trans>Open a file first</Trans>
        </Note>
      )
    }
    if (!place) {
      return (
        <Note>
          <Trans>Type a line, or a line and a column like 12:5</Trans>
        </Note>
      )
    }
    const { line, column } = place
    return (
      <CommandGroup>
        <CommandItem
          value='line'
          onSelect={() => choose(() => reveal(activePath, { line, column: column - 1, length: 0 }))}
        >
          <FileIcon name={name} />
          <span className='truncate'>
            {column > 1 ? t`Go to line ${line}, column ${column} in ${name}` : t`Go to line ${line} in ${name}`}
          </span>
        </CommandItem>
      </CommandGroup>
    )
  }

  const fileList = (text: string) => {
    if (isRemote) return <Note>{translate(NOT_ON_REMOTE)}</Note>
    if (root === null) {
      return (
        <Note>
          <Trans>Open a project first</Trans>
        </Note>
      )
    }
    const known = new Set(files)
    const used = recent.filter((path) => isInside(root, path)).map((path) => relativeTo(root, path))
    const items = (paths: ReadonlyArray<string>) =>
      paths.map((path) => <FileItem key={path} path={path} onChoose={() => chooseFile(path)} />)
    if (text) {
      const ranked = rankedFiles(files, used, text, MAX_FILES)
      if (ranked.length > 0) return <CommandGroup>{items(ranked)}</CommandGroup>
      return (
        <Note>
          <Trans>No files found.</Trans>
        </Note>
      )
    }
    // The file in front is where you are already, so the one before it is the first.
    const others = used.filter((path) => known.has(path) && joinPath(root, path) !== activePath)
    const skipped = new Set(others)
    const rest = files.filter((path) => !skipped.has(path)).slice(0, Math.max(MAX_FILES - others.length, 0))
    return (
      <>
        {others.length > 0 ? <CommandGroup heading={t`Recently opened`}>{items(others)}</CommandGroup> : null}
        {rest.length > 0 ? (
          <CommandGroup heading={others.length > 0 ? t`Files` : undefined}>{items(rest)}</CommandGroup>
        ) : null}
      </>
    )
  }

  const listOf = () => {
    switch (goTo.mode) {
      case 'files':
        return fileList(goTo.text)
      case 'line':
        return lineList()
      case 'symbols':
        return symbolList(goTo.text)
      case 'project':
        return projectList(goTo.text)
    }
  }

  return (
    <Dialog open={isOpen} onOpenChange={(open) => setOpen(open)}>
      <DialogHeader className='sr-only'>
        <DialogTitle>{t`Go to file`}</DialogTitle>
        <DialogDescription>{t`Files, lines and symbols of the project`}</DialogDescription>
      </DialogHeader>
      <DialogContent
        showCloseButton={false}
        // Radix selects the whole text, and the first key would then type over the `@` or `#`.
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          inputRef.current?.focus()
        }}
        onCloseAutoFocus={(event) => {
          const action = chosenRef.current
          chosenRef.current = null
          if (!action) return
          event.preventDefault()
          action()
        }}
        className='top-1/3 translate-y-0 overflow-hidden p-0 sm:max-w-xl'
      >
        <Command shouldFilter={false} value={selected} onValueChange={setSelected}>
          <CommandInput
            ref={inputRef}
            aria-label={t`Go to file, line or symbol`}
            placeholder={t`File name, :line, @symbol or #symbol in the project`}
            value={query}
            onValueChange={setQuery}
          />
          <CommandList className='max-h-96'>{listOf()}</CommandList>
        </Command>
      </DialogContent>
    </Dialog>
  )
}
