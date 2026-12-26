import { Trans, useLingui } from '@lingui/react/macro'
import { useShallow } from 'zustand/react/shallow'
import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { revealInFinder } from '@/features/files/utils'
import { SettingsRowFrame } from '@/features/settings/components/settings-card'
import { useSettings } from '@/features/settings/store'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { useWorkspace } from '@/features/workspace/store'
import type { Project } from '@/features/workspace/types'
import { ipc } from '@/lib/ipc'
import type { WorktreeEntry } from '@/lib/ipc'
import { FolderGit2Icon, FolderOpenIcon, RefreshCwIcon, Trash2Icon } from 'lucide-react'
import { formatSize } from '../names'
import { idleTargets, unusedTargets } from '../targets'
import {
  deleteListedWorktree,
  ignoredLabel,
  isStaleWorktree,
  looseLabel,
  readWorktree,
  uncommittedLabel
} from '../utils'
import type { WorktreeReading } from '../utils'

type ProjectWorktreesGroupProps = { project: Project }

export const ProjectWorktreesGroup = ({ project }: ProjectWorktreesGroupProps) => {
  const { t } = useLingui()
  const updateProject = useWorkspace((state) => state.updateProject)
  const location = useSettings((state) => state.worktreeLocation)

  const hidden = useWorkspace(useShallow((state) => unusedTargets(state.threads)))

  const [all, setAll] = useState<Array<WorktreeEntry> | null>(null)

  const load = useCallback(() => {
    ipc.worktreeList(project.path, location, true).then(setAll, () => setAll([]))
  }, [project.path, location])

  useEffect(() => {
    load()
  }, [load])

  const entries = all?.filter((entry) => !hidden.includes(entry.path)) ?? null
  const id = (name: string) => `project-worktree-${name}`
  return (
    <section className='flex flex-col gap-2'>
      <h3 className='label'>
        <Trans>Worktrees</Trans>
      </h3>
      <div className='settings-rows'>
        <SettingsRowFrame
          id={id('default')}
          title={t`Start new threads in a worktree`}
          description={t`Each new thread gets its own checkout on a new branch. You can still pick per thread.`}
        >
          <Switch
            id={id('default')}
            aria-describedby={`${id('default')}-description`}
            checked={project.worktreeByDefault !== false}
            onCheckedChange={(checked) => updateProject(project.id, { worktreeByDefault: checked ? undefined : false })}
          />
        </SettingsRowFrame>
        <SettingsRowFrame
          id={id('setup')}
          title={t`Setup command`}
          description={
            <Trans>
              Runs in a terminal tab in each new worktree. Files git ignores are copied in when they match{' '}
              <code className='font-mono'>.worktreeinclude</code> (default <code className='font-mono'>.env*</code>).
            </Trans>
          }
        >
          <SetupCommandInput key={project.id} id={id('setup')} project={project} />
        </SettingsRowFrame>
        <div className='flex flex-col gap-1 px-4 py-3'>
          <div className='flex items-center gap-2'>
            <span className='flex-1 text-[13px] text-foreground'>
              <Trans>Worktrees on disk</Trans>
            </span>
            <IconTooltip label={t`Refresh`}>
              <Button variant='ghost' size='icon-xs' aria-label={t`Refresh`} onClick={load}>
                <RefreshCwIcon />
              </Button>
            </IconTooltip>
          </div>
          {entries === null ? null : entries.length === 0 ? (
            <p className='text-xs text-muted-foreground'>
              <Trans>No worktrees made by Mood Code.</Trans>
            </p>
          ) : (
            <ul className='flex flex-col'>
              {entries.map((entry) => (
                <WorktreeRow key={entry.path} project={project} entry={entry} onChanged={load} />
              ))}
            </ul>
          )}
        </div>
      </div>
    </section>
  )
}

type SetupCommandInputProps = { id: string; project: Project }

const SetupCommandInput = ({ id, project }: SetupCommandInputProps) => {
  const updateProject = useWorkspace((state) => state.updateProject)

  const [text, setText] = useState(project.worktreeSetup ?? '')

  const handleCommit = () => {
    const trimmed = text.trim()
    if (trimmed !== (project.worktreeSetup ?? '')) updateProject(project.id, { worktreeSetup: trimmed || undefined })
  }

  return (
    <Input
      id={id}
      aria-describedby={`${id}-description`}
      value={text}
      placeholder='pnpm install'
      onChange={(event) => setText(event.target.value)}
      onBlur={handleCommit}
      onKeyDown={(event) => {
        if (event.key === 'Enter') event.currentTarget.blur()
      }}
      spellCheck={false}
      autoComplete='off'
      className='w-52 font-mono md:text-[13px]'
    />
  )
}

const lossesOf = ({ uncommitted, ignored }: Pick<WorktreeEntry, 'uncommitted' | 'ignored'>, loose = 0) => {
  const ignoredText = ignoredLabel(ignored)
  return [
    ...(uncommitted > 0 ? [uncommittedLabel(uncommitted)] : []),
    ...(loose > 0 ? [looseLabel(loose)] : []),
    ...(ignoredText ? [ignoredText] : [])
  ]
}

type WorktreeRowProps = { project: Project; entry: WorktreeEntry; onChanged: () => void }

const WorktreeRow = ({ project, entry, onChanged }: WorktreeRowProps) => {
  const { t } = useLingui()
  const isStale = useWorkspace((state) => isStaleWorktree(entry, state.threads))
  const isRunning = useWorkspace((state) => idleTargets(state.threads, [entry.path]).length === 0)

  const [asked, setAsked] = useState<WorktreeReading | null>(null)
  const [isBusy, setIsBusy] = useState(false)

  const isConfirming = asked !== null
  const losses = asked?.state ? lossesOf(asked.state, asked.state.loose.count) : lossesOf(entry)

  const deleteAs = async ({ state, fingerprint }: WorktreeReading) => {
    await deleteListedWorktree(project, entry, { force: (state?.uncommitted ?? 0) > 0, shown: fingerprint })
    setAsked(null)
    onChanged()
  }

  // The list can be old, so what would be lost is read again before it is asked about.
  const askOrDelete = async () => {
    const { path, branch } = entry
    const reading = await readWorktree(project.path, { path, target: path, base: null, branch })
    const { state, problem } = reading
    if (problem !== null) toast.error(t`Could not delete the worktree`, { description: problem })
    else if (state && lossesOf(state, state.loose.count).length > 0) setAsked(reading)
    else await deleteAs(reading)
  }

  const handleDelete = async () => {
    setIsBusy(true)
    await (asked ? deleteAs(asked) : askOrDelete())
    setIsBusy(false)
  }

  const size = formatSize(entry.size ?? 0)
  const deleteLabel = isConfirming ? t`Delete and lose them` : t`Delete worktree`
  return (
    <li className='flex items-center gap-2 py-1.5'>
      <FolderGit2Icon className='size-3.5 shrink-0 text-muted-foreground' />
      <span className='flex min-w-0 flex-1 flex-col'>
        <span className='flex min-w-0 items-center gap-1.5'>
          <span className='truncate font-mono text-xs text-foreground'>{entry.branch ?? t`Detached HEAD`}</span>
          {entry.merged ? (
            <Badge variant='secondary'>
              <Trans>merged</Trans>
            </Badge>
          ) : null}
          {isStale ? (
            <Badge variant='outline'>
              <Trans>stale</Trans>
            </Badge>
          ) : null}
        </span>
        <span className='truncate text-xs text-muted-foreground'>
          {entry.missing ? <Trans>Folder missing</Trans> : [size, ...losses].join(' · ')}
        </span>
      </span>
      {entry.missing ? null : (
        <IconTooltip label={t`Reveal in Finder`}>
          <Button
            variant='ghost'
            size='icon-xs'
            aria-label={t`Reveal in Finder`}
            onClick={() => revealInFinder(entry.path)}
          >
            <FolderOpenIcon />
          </Button>
        </IconTooltip>
      )}
      <IconTooltip label={isRunning ? t`Stop the agent first` : deleteLabel}>
        <Button
          variant={isConfirming ? 'destructive' : 'ghost'}
          size={isConfirming ? 'xs' : 'icon-xs'}
          aria-label={deleteLabel}
          disabled={isBusy || isRunning}
          onClick={() => void handleDelete()}
        >
          <Trash2Icon />
          {isConfirming ? deleteLabel : null}
        </Button>
      </IconTooltip>
    </li>
  )
}
