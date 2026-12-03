import { ChevronRightIcon, FolderIcon, FolderOpenIcon } from 'lucide-react'
import { useEffect } from 'react'

import { useEditor } from '@/features/editor/store'
import type { Project } from '@/features/workspace/types'
import type { DirEntry } from '@/lib/ipc'
import { cn } from '@/lib/utils'

import { useFiles } from '../store'
import { fileIconSvg } from '../utils'

type TreeNodeProps = { entry: DirEntry; depth: number }

const TreeNode = ({ entry, depth }: TreeNodeProps) => {
  const isOpen = useFiles((state) => Boolean(state.expanded[entry.path]))
  const children = useFiles((state) => state.children[entry.path])
  const toggle = useFiles((state) => state.toggle)
  const openFile = useEditor((state) => state.openFile)
  const isActive = useEditor((state) => state.activePath === entry.path)

  const handleClick = () => {
    if (entry.isDir) toggle(entry.path)
    else openFile(entry.path)
  }

  const FolderGlyph = isOpen ? FolderOpenIcon : FolderIcon
  return (
    <>
      <button
        type="button"
        title={entry.path}
        onClick={handleClick}
        style={{ paddingLeft: depth * 12 + 6 }}
        className={cn(
          'flex h-6 w-full items-center gap-1.5 rounded-sm pr-2 text-left text-[13px] hover:bg-sidebar-accent',
          isActive && 'bg-sidebar-accent text-sidebar-accent-foreground'
        )}
      >
        {entry.isDir ? (
          <>
            <ChevronRightIcon
              className={cn('size-3.5 shrink-0 text-muted-foreground transition-transform', isOpen && 'rotate-90')}
            />
            <FolderGlyph className="size-4 shrink-0 text-sky-500" />
          </>
        ) : (
          <span
            className="ml-5 size-4 shrink-0 [&>svg]:size-4"
            dangerouslySetInnerHTML={{ __html: fileIconSvg(entry.name) }}
          />
        )}
        <span className="truncate">{entry.name}</span>
      </button>
      {entry.isDir && isOpen
        ? children?.map((child) => <TreeNode key={child.path} entry={child} depth={depth + 1} />)
        : null}
    </>
  )
}

type FileTreeProps = { project: Project }

export const FileTree = ({ project }: FileTreeProps) => {
  const rootEntries = useFiles((state) => state.children[project.path])
  const loadDir = useFiles((state) => state.loadDir)

  useEffect(() => {
    void loadDir(project.path)
  }, [project.path, loadDir])

  if (!rootEntries) return <p className="p-3 text-xs text-muted-foreground">Loading…</p>
  return (
    <div className="p-1">
      {rootEntries.map((entry) => (
        <TreeNode key={entry.path} entry={entry} depth={0} />
      ))}
    </div>
  )
}
