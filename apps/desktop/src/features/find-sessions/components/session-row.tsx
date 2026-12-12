import { Plural, Trans, useLingui } from '@lingui/react/macro'
import { memo } from 'react'
import { Checkbox } from '@/components/ui/checkbox'
import { ProjectAvatar } from '@/features/workspace/components/project-avatar'
import type { Project } from '@/features/workspace/types'
import { DAY, MEDIUM_DATE, formatDate, useDateFormat } from '@/lib/dates'
import type { FoundSession } from '@/lib/ipc'
import { cn } from '@/lib/utils'
import { ChevronDownIcon } from 'lucide-react'
import { hasMatch, highlightParts, homeShort, snippetParts, sourceLabel } from '../sessions'
import type { ProjectPick, TextPart } from '../types'
import { ProjectPicker } from './project-picker'

type SessionRowProps = {
  session: FoundSession
  query: string
  home: string
  year: number
  isChecked: boolean
  isActive: boolean
  project: Project | null
  projects: ReadonlyArray<Project>
  importedInto: Project | null | undefined
  onToggle: (session: FoundSession) => void
  onActivate: (session: FoundSession) => void
  onPick: (session: FoundSession, pick: ProjectPick) => void
  onAdd: (session: FoundSession, folder: string) => void
}

export const SessionRow = memo(
  ({
    session,
    query,
    home,
    year,
    isChecked,
    isActive,
    project,
    projects,
    importedInto,
    onToggle,
    onActivate,
    onPick,
    onAdd
  }: SessionRowProps) => {
    const { t } = useLingui()
    useDateFormat()

    const isImported = importedInto !== undefined
    const prompt = highlightParts(session.firstPrompt, query)
    const snippet = query.trim() !== '' && !hasMatch(prompt) && session.snippet ? snippetParts(session.snippet) : null
    const isThisYear = new Date(session.updatedAt).getFullYear() === year
    const folder = session.cwd === null ? t`no folder` : homeShort(session.cwd, home)
    const canAdd = session.cwd !== null && session.cwdExists && project === null
    return (
      <div
        role='option'
        aria-selected={isActive}
        data-session-row={isActive ? 'active' : undefined}
        onClick={() => onActivate(session)}
        onDoubleClick={() => !isImported && onToggle(session)}
        className={cn(
          'grid cursor-default grid-cols-[16px_minmax(0,1fr)_auto] items-start gap-x-3 border-b border-line px-4 py-3',
          isActive ? 'bg-raise' : 'hover:bg-raise/50',
          isImported && 'text-muted-foreground'
        )}
      >
        <Checkbox
          checked={isChecked}
          disabled={isImported}
          aria-label={t`Select for import`}
          onClick={(event) => event.stopPropagation()}
          onCheckedChange={() => onToggle(session)}
          className='mt-0.5'
        />
        <div className='flex min-w-0 flex-col gap-1'>
          <p className='truncate text-[14px] leading-5'>
            <Highlighted parts={prompt} />
          </p>
          {snippet ? (
            <p className='truncate text-[12px] leading-4 text-muted-foreground'>
              <Highlighted parts={snippet} />
            </p>
          ) : null}
          <p className='flex min-w-0 items-center gap-2.5 font-mono text-[11px] leading-4 text-muted-foreground'>
            <span className='shrink-0 tracking-[0.06em] uppercase'>{sourceLabel(session.source)}</span>
            <span className='min-w-0 truncate'>{folder}</span>
            <span className='shrink-0'>
              <Plural value={session.turns} one='# turn' other='# turns' />
            </span>
          </p>
        </div>
        <div className='flex flex-col items-end gap-1 font-mono text-[11px] leading-5 text-muted-foreground'>
          <span className='tabular-nums'>{formatDate(session.updatedAt, isThisYear ? DAY : MEDIUM_DATE)}</span>
          {isImported ? (
            <span className='leading-4'>
              <Trans>imported</Trans>
              {importedInto ? ` · ${importedInto.name}` : null}
            </span>
          ) : (
            <ProjectPicker
              projects={projects}
              current={project}
              addFolder={canAdd ? session.cwd : null}
              onPick={(pick) => onPick(session, pick)}
              onAdd={(added) => onAdd(session, added)}
            >
              <button
                type='button'
                onClick={(event) => event.stopPropagation()}
                aria-label={t`Project for this session`}
                className='flex h-5 max-w-40 items-center gap-1 rounded px-1 focus-ring hover:bg-raise hover:text-foreground'
              >
                {project ? (
                  <>
                    <span aria-hidden>→</span>
                    <ProjectAvatar project={project} size='xs' />
                    <span className='truncate text-fg2'>{project.name}</span>
                  </>
                ) : (
                  <span>
                    <Trans>no project</Trans>
                  </span>
                )}
                <ChevronDownIcon className='size-3 shrink-0' />
              </button>
            </ProjectPicker>
          )}
        </div>
      </div>
    )
  }
)

SessionRow.displayName = 'SessionRow'

const Highlighted = ({ parts }: { parts: ReadonlyArray<TextPart> }) =>
  parts.map((part, index) =>
    part.isMatch ? (
      <mark key={index} className='rounded-[2px] bg-warn/25 text-foreground'>
        {part.text}
      </mark>
    ) : (
      <span key={index}>{part.text}</span>
    )
  )
