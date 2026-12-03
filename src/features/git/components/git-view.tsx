import { GitBranchIcon } from 'lucide-react'

import { useEditor } from '@/features/editor/store'
import { fileIconSvg, joinPath } from '@/features/files/utils'
import type { Project } from '@/features/workspace/types'
import { cn } from '@/lib/utils'

import { useGit } from '../store'

const CODE_COLORS: Record<string, string> = {
  M: 'text-amber-500',
  A: 'text-emerald-500',
  D: 'text-red-500',
  R: 'text-sky-500',
  '??': 'text-emerald-500'
}

type GitViewProps = { project: Project }

export const GitView = ({ project }: GitViewProps) => {
  const status = useGit((state) => state.status)
  const openFile = useEditor((state) => state.openFile)

  if (!status) return <p className="p-3 text-xs text-muted-foreground">Loading git status…</p>
  if (!status.isRepo) return <p className="p-3 text-xs text-muted-foreground">This folder is not a git repository.</p>

  return (
    <div className="flex flex-col gap-1 p-2">
      <div className="flex items-center gap-1.5 px-1 pb-1 text-xs font-medium">
        <GitBranchIcon className="size-3.5" />
        {status.branch ?? 'detached'}
        <span className="ml-auto text-muted-foreground">{status.files.length} changed</span>
      </div>
      {status.files.length === 0 ? <p className="px-1 text-xs text-muted-foreground">Working tree clean.</p> : null}
      {status.files.map((file) => (
        <button
          key={file.path}
          type="button"
          title={file.path}
          onClick={() => openFile(joinPath(project.path, file.path))}
          className="flex items-center gap-2 rounded px-1 py-0.5 text-left text-xs hover:bg-sidebar-accent"
        >
          <span
            className="size-3.5 shrink-0 [&>svg]:size-3.5"
            dangerouslySetInnerHTML={{ __html: fileIconSvg(file.path.split('/').pop() ?? file.path) }}
          />
          <span className="min-w-0 flex-1 truncate">{file.path}</span>
          <span className={cn('font-mono text-[10px]', CODE_COLORS[file.code] ?? 'text-muted-foreground')}>
            {file.code === '??' ? 'U' : file.code}
          </span>
        </button>
      ))}
    </div>
  )
}
