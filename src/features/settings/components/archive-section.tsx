import { useNavigate } from '@tanstack/react-router'
import { ArchiveRestoreIcon, SearchIcon, Trash2Icon } from 'lucide-react'
import { useState } from 'react'

import { Button } from '@/components/ui/button'
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty'
import { DeleteSessionDialog } from '@/features/sidebar/components/delete-session-dialog'
import { ProjectAvatar } from '@/features/workspace/components/project-avatar'
import { useWorkspace } from '@/features/workspace/store'
import type { Project, Session } from '@/features/workspace/types'
import { formatDateTime, setSessionArchived } from '@/features/workspace/utils'

import { useSettingsDialog } from '../store'

export const ArchiveSection = () => {
  const navigate = useNavigate()

  const sessions = useWorkspace((state) => state.sessions)
  const projects = useWorkspace((state) => state.projects)
  const close = useSettingsDialog((state) => state.close)

  const [search, setSearch] = useState('')
  const [deleting, setDeleting] = useState<Session | null>(null)

  const handleOpen = (sessionId: string) => {
    close()
    void navigate({ to: '/sessions/$sessionId', params: { sessionId } })
  }

  const projectOf = (session: Session) => projects.find((project) => project.id === session.projectId) ?? null
  const archived = sessions
    .filter((session) => session.archivedAt !== null)
    .sort((a, b) => (b.archivedAt ?? 0) - (a.archivedAt ?? 0))
  const query = search.trim().toLowerCase()
  const shown = query
    ? archived.filter((session) =>
        `${session.title} ${projectOf(session)?.name ?? 'No project'}`.toLowerCase().includes(query)
      )
    : archived

  if (archived.length === 0) {
    return (
      <Empty className="rounded-lg border py-10">
        <EmptyHeader>
          <EmptyTitle className="text-[13px]">No archived sessions</EmptyTitle>
          <EmptyDescription className="text-xs">
            Archive a session from its right-click menu to hide it from the list without deleting it.
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    )
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-3 px-4">
        <p className="min-w-0 flex-1 text-xs text-muted-foreground">
          Hidden from the session list, with their history kept. Restore puts a session back where it was.
        </p>
        <div className="relative w-56 shrink-0">
          <SearchIcon className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search archived sessions"
            aria-label="Search archived sessions"
            className="input-field h-7 w-full pr-2 pl-7 text-[13px]"
          />
        </div>
      </div>
      {shown.length === 0 ? (
        <p className="px-4 py-3 text-xs text-muted-foreground">No archived sessions match “{search.trim()}”.</p>
      ) : (
        <div className="divide-y rounded-lg border bg-card">
          {shown.map((session) => (
            <ArchivedRow
              key={session.id}
              session={session}
              project={projectOf(session)}
              onOpen={() => handleOpen(session.id)}
              onDelete={() => setDeleting(session)}
            />
          ))}
        </div>
      )}
      {deleting ? (
        <DeleteSessionDialog
          session={deleting}
          open
          onOpenChange={(open) => {
            if (!open) setDeleting(null)
          }}
        />
      ) : null}
    </div>
  )
}

type ArchivedRowProps = { session: Session; project: Project | null; onOpen: () => void; onDelete: () => void }

const ArchivedRow = ({ session, project, onOpen, onDelete }: ArchivedRowProps) => (
  <div className="flex min-h-12 items-center gap-3 px-4 py-2">
    <ProjectAvatar project={project} size="md" />
    <button
      type="button"
      onClick={onOpen}
      className="flex min-w-0 flex-1 flex-col items-start rounded-sm text-left focus-ring"
    >
      <span className="max-w-full truncate text-[13px] text-foreground hover:underline">{session.title}</span>
      <span className="max-w-full truncate text-xs text-muted-foreground">
        {project?.name ?? 'No project'} · Archived {formatDateTime(session.archivedAt ?? session.updatedAt)}
      </span>
    </button>
    <Button variant="ghost" size="sm" onClick={() => setSessionArchived(session.id, false)}>
      <ArchiveRestoreIcon data-icon="inline-start" />
      Restore
    </Button>
    <Button
      variant="ghost"
      size="sm"
      aria-label={`Delete ${session.title}`}
      onClick={onDelete}
      className="text-muted-foreground hover:text-destructive"
    >
      <Trash2Icon data-icon="inline-start" />
      Delete
    </Button>
  </div>
)
