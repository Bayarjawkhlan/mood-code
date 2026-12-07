import { useNavigate } from '@tanstack/react-router'
import { ArchiveRestoreIcon, SearchIcon, Trash2Icon } from 'lucide-react'
import { useState } from 'react'

import { Button } from '@/components/ui/button'
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty'
import { DeleteThreadDialog } from '@/features/sidebar/components/delete-thread-dialog'
import { ProjectAvatar } from '@/features/workspace/components/project-avatar'
import { useWorkspace } from '@/features/workspace/store'
import type { Project, Thread } from '@/features/workspace/types'
import { formatDateTime, setThreadArchived } from '@/features/workspace/utils'

import { useSettingsDialog } from '../store'

export const ArchiveSection = () => {
  const navigate = useNavigate()

  const threads = useWorkspace((state) => state.threads)
  const projects = useWorkspace((state) => state.projects)
  const close = useSettingsDialog((state) => state.close)

  const [search, setSearch] = useState('')
  const [deleting, setDeleting] = useState<Thread | null>(null)

  const handleOpen = (threadId: string) => {
    close()
    void navigate({ to: '/threads/$threadId', params: { threadId } })
  }

  const projectOf = (thread: Thread) => projects.find((project) => project.id === thread.projectId) ?? null
  const archived = threads
    .filter((thread) => thread.archivedAt !== null)
    .sort((a, b) => (b.archivedAt ?? 0) - (a.archivedAt ?? 0))
  const query = search.trim().toLowerCase()
  const shown = query
    ? archived.filter((thread) =>
        `${thread.title} ${projectOf(thread)?.name ?? 'No project'}`.toLowerCase().includes(query)
      )
    : archived

  if (archived.length === 0) {
    return (
      <Empty className="rounded-lg border py-10">
        <EmptyHeader>
          <EmptyTitle className="text-[13px]">No archived threads</EmptyTitle>
          <EmptyDescription className="text-xs">
            Archive a thread from its right-click menu to hide it from the list without deleting it.
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    )
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-3 px-4">
        <p className="min-w-0 flex-1 text-xs text-muted-foreground">
          Hidden from the thread list, with their history kept. Restore puts a thread back where it was.
        </p>
        <div className="relative w-56 shrink-0">
          <SearchIcon className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search archived threads"
            aria-label="Search archived threads"
            className="input-field h-7 w-full pr-2 pl-7 text-[13px]"
          />
        </div>
      </div>
      {shown.length === 0 ? (
        <p className="px-4 py-3 text-xs text-muted-foreground">No archived threads match “{search.trim()}”.</p>
      ) : (
        <div className="divide-y rounded-lg border bg-card">
          {shown.map((thread) => (
            <ArchivedRow
              key={thread.id}
              thread={thread}
              project={projectOf(thread)}
              onOpen={() => handleOpen(thread.id)}
              onDelete={() => setDeleting(thread)}
            />
          ))}
        </div>
      )}
      {deleting ? (
        <DeleteThreadDialog
          thread={deleting}
          open
          onOpenChange={(open) => {
            if (!open) setDeleting(null)
          }}
        />
      ) : null}
    </div>
  )
}

type ArchivedRowProps = { thread: Thread; project: Project | null; onOpen: () => void; onDelete: () => void }

const ArchivedRow = ({ thread, project, onOpen, onDelete }: ArchivedRowProps) => (
  <div className="flex min-h-12 items-center gap-3 px-4 py-2">
    <ProjectAvatar project={project} size="md" />
    <button
      type="button"
      onClick={onOpen}
      className="flex min-w-0 flex-1 flex-col items-start rounded-sm text-left focus-ring"
    >
      <span className="max-w-full truncate text-[13px] text-foreground hover:underline">{thread.title}</span>
      <span className="max-w-full truncate text-xs text-muted-foreground">
        {project?.name ?? 'No project'} · Archived {formatDateTime(thread.archivedAt ?? thread.updatedAt)}
      </span>
    </button>
    <Button variant="ghost" size="sm" onClick={() => setThreadArchived(thread.id, false)}>
      <ArchiveRestoreIcon data-icon="inline-start" />
      Restore
    </Button>
    <Button
      variant="ghost"
      size="sm"
      aria-label={`Delete ${thread.title}`}
      onClick={onDelete}
      className="text-muted-foreground hover:text-destructive"
    >
      <Trash2Icon data-icon="inline-start" />
      Delete
    </Button>
  </div>
)
