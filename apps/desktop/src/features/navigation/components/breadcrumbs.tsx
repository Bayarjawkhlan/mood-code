import { useLingui } from '@lingui/react/macro'
import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { focusDoc, revealInFile } from '@/features/editor/buffers'
import { useEditor } from '@/features/editor/store'
import { listDirAt } from '@/features/environments/utils'
import { FileIcon } from '@/features/files/components/file-icon'
import { baseName, isInside, parentFolder } from '@/features/files/paths'
import { SymbolIcon } from '@/features/symbols/components/symbol-icon'
import { useCursorSymbols } from '@/features/symbols/cursor'
import type { CodeSymbol, FileSymbols } from '@/features/symbols/types'
import { placeOf, symbolsAround } from '@/features/symbols/utils'
import { projectRootOf } from '@/features/workspace/project-root'
import type { DirEntry } from '@/lib/ipc'
import { ChevronRightIcon, CornerLeftUpIcon, FolderIcon } from 'lucide-react'
import { crumbFolders, symbolLevels } from '../breadcrumbs'
import { CrumbList, CrumbMenu } from './crumb-menu'
import type { CrumbItem } from './crumb-menu'

const UP = '..'

type FolderListProps = {
  start: string
  root: string
  path: string
  onChosen: (action: () => void) => void
}

const FolderList = ({ start, root, path, onChosen }: FolderListProps) => {
  const { t } = useLingui()
  const openFile = useEditor((state) => state.openFile)
  const [folder, setFolder] = useState(start)
  const [listed, setListed] = useState<{ folder: string; entries: ReadonlyArray<DirEntry>; error?: string } | null>(
    null
  )

  useEffect(() => {
    let cancelled = false
    listDirAt(folder).then(
      (entries) => {
        if (!cancelled) setListed({ folder, entries })
      },
      (error: unknown) => {
        if (!cancelled) setListed({ folder, entries: [], error: String(error) })
      }
    )
    return () => {
      cancelled = true
    }
  }, [folder])

  const current = listed?.folder === folder ? listed : null
  const up: ReadonlyArray<CrumbItem> =
    folder === root
      ? []
      : [
          {
            id: UP,
            label: UP,
            icon: <CornerLeftUpIcon className='text-muted-foreground' />,
            isHere: false,
            onChoose: () => setFolder(parentFolder(folder))
          }
        ]
  const items = current?.entries.map((entry): CrumbItem => ({
    id: entry.path,
    label: entry.name,
    icon: entry.isDir ? <FolderIcon className='text-muted-foreground' /> : <FileIcon name={entry.name} />,
    isHere: isInside(entry.path, path),
    onChoose: () => {
      if (entry.isDir) setFolder(entry.path)
      else if (entry.path === path) focusDoc(path)
      else openFile(entry.path, { isPreview: true })
    }
  }))
  const folders = new Set(current?.entries.filter((entry) => entry.isDir).map((entry) => entry.path))
  const name = baseName(folder)
  return (
    <CrumbList
      key={folder}
      label={t`Find in ${name}`}
      items={items ? [...up, ...items] : null}
      error={current?.error}
      isStep={(id) => id === UP || folders.has(id)}
      onChosen={onChosen}
    />
  )
}

type SymbolListProps = {
  path: string
  file: FileSymbols
  symbols: ReadonlyArray<CodeSymbol>
  here: CodeSymbol | null
  onChosen: (action: () => void) => void
}

const SymbolList = ({ path, file, symbols, here, onChosen }: SymbolListProps) => {
  const { t } = useLingui()
  const items = symbols.map((symbol): CrumbItem => ({
    id: String(symbol.nameFrom),
    label: symbol.name,
    icon: <SymbolIcon kind={symbol.kind} />,
    isHere: symbol === here,
    onChoose: () => revealInFile(path, placeOf(file.doc, symbol), { isPreview: true })
  }))
  return <CrumbList label={t`Find a symbol`} items={items} onChosen={onChosen} />
}

const Separator = () => <ChevronRightIcon aria-hidden className='size-3 shrink-0 opacity-60' />

export const Breadcrumbs = ({ groupId, path }: { groupId: string; path: string }) => {
  const { t } = useLingui()
  const { file, pos } = useCursorSymbols(groupId, path)

  const navRef = useRef<HTMLElement>(null)
  const levels = useMemo(() => (file ? symbolLevels(file.symbols, symbolsAround(file.symbols, pos)) : []), [file, pos])

  // In a narrow editor the end, where the cursor is, matters more than the first folders.
  useEffect(() => {
    const nav = navRef.current
    if (!nav) return
    const showEnd = () => {
      if (!nav.contains(document.activeElement)) nav.scrollLeft = nav.scrollWidth
    }
    showEnd()
    const observer = new ResizeObserver(showEnd)
    observer.observe(nav)
    return () => observer.disconnect()
  }, [levels])

  const root = projectRootOf(path) ?? parentFolder(path)
  return (
    <nav
      ref={navRef}
      aria-label={t`Breadcrumbs`}
      data-breadcrumbs={groupId}
      className='flex h-6 shrink-0 [scrollbar-width:none] items-center overflow-x-auto border-b border-line px-2 text-[12px] text-muted-foreground select-none'
    >
      {crumbFolders(root, path).map((folder) => (
        <Fragment key={folder}>
          <CrumbMenu label={baseName(folder)}>
            {(onChosen) => <FolderList start={parentFolder(folder)} root={root} path={path} onChosen={onChosen} />}
          </CrumbMenu>
          <Separator />
        </Fragment>
      ))}
      <CrumbMenu label={baseName(path)} icon={<FileIcon name={baseName(path)} className='size-3.5 shrink-0' />}>
        {(onChosen) => <FolderList start={parentFolder(path)} root={root} path={path} onChosen={onChosen} />}
      </CrumbMenu>
      {file
        ? levels.map(({ symbols, here }, index) => (
            <Fragment key={index}>
              <Separator />
              <CrumbMenu label={here?.name ?? '…'} icon={here ? <SymbolIcon kind={here.kind} /> : null}>
                {(onChosen) => <SymbolList path={path} file={file} symbols={symbols} here={here} onChosen={onChosen} />}
              </CrumbMenu>
            </Fragment>
          ))
        : null}
    </nav>
  )
}
