import { useLingui } from '@lingui/react/macro'
import { ChevronRightIcon } from 'lucide-react'
import { useMemo, useState } from 'react'

import { ScrollArea } from '@/components/ui/scroll-area'
import { FileIcon } from '@/features/files/components/file-icon'
import { baseName } from '@/features/files/utils'
import type { SearchFile } from '@/lib/ipc'
import { cn } from '@/lib/utils'

import { useSearch } from '../store'
import { openMatch, previewParts, relativeFolder, sortedFiles } from '../utils'

type FileGroupProps = { root: string; file: SearchFile; isCollapsed: boolean; onToggle: () => void }

const FileGroup = ({ root, file, isCollapsed, onToggle }: FileGroupProps) => {
  const name = baseName(file.path)
  const folder = relativeFolder(root, file.path)
  return (
    <li>
      <button
        type="button"
        aria-expanded={!isCollapsed}
        title={file.path}
        onClick={onToggle}
        className="flex h-[22px] w-full items-center gap-1 pr-2 pl-1 text-left text-[13px] focus-ring hover:bg-sidebar-accent focus-visible:ring-inset"
      >
        <ChevronRightIcon className={cn('size-4 shrink-0 text-muted-foreground', !isCollapsed && 'rotate-90')} />
        <FileIcon name={name} className="mr-0.5" />
        <span className="shrink-0 truncate">{name}</span>
        <span className="min-w-0 flex-1 truncate text-[12px] text-muted-foreground">{folder}</span>
        <span className="shrink-0 rounded-full bg-secondary px-1.5 text-[11px] leading-4 text-secondary-foreground">
          {file.matches.length}
        </span>
      </button>
      {isCollapsed ? null : (
        <ul>
          {file.matches.map((match) => {
            const { before, hit, after } = previewParts(match)
            return (
              <li key={`${match.line}:${match.column}`}>
                <button
                  type="button"
                  title={`${name}:${match.line}:${match.column + 1}`}
                  onClick={() => openMatch(file.path, match)}
                  className="flex h-[22px] w-full items-center pr-2 pl-9 text-left font-mono text-[12px] whitespace-pre focus-ring hover:bg-sidebar-accent focus-visible:ring-inset"
                >
                  <span className="min-w-0 truncate text-muted-foreground">
                    {before}
                    <span className="rounded-[2px] bg-(--code-selection) text-foreground">{hit}</span>
                    {after}
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </li>
  )
}

export const SearchResults = ({ root }: { root: string }) => {
  const { t } = useLingui()
  const files = useSearch((state) => state.files)

  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set())

  const handleToggle = (path: string) =>
    setCollapsed((current) => {
      const next = new Set(current)
      if (!next.delete(path)) next.add(path)
      return next
    })

  const sorted = useMemo(() => sortedFiles(files), [files])
  if (sorted.length === 0) return <div className="flex-1" />
  return (
    <ScrollArea className="min-h-0 flex-1 [&_[data-slot=scroll-area-viewport]>div]:block!">
      <ul aria-label={t`Search results`} className="pb-2">
        {sorted.map((file) => (
          <FileGroup
            key={file.path}
            root={root}
            file={file}
            isCollapsed={collapsed.has(file.path)}
            onToggle={() => handleToggle(file.path)}
          />
        ))}
      </ul>
    </ScrollArea>
  )
}
