import { Trans, useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger
} from '@/components/ui/context-menu'
import { Spinner } from '@/components/ui/spinner'
import { ComboKeys } from '@/features/shortcuts/components/combo-keys'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import type { Project } from '@/features/workspace/types'
import { cn } from '@/lib/utils'
import { PencilIcon, PlayIcon, PlusIcon, RotateCwIcon, SquareIcon, Trash2Icon } from 'lucide-react'
import { useScripts } from '../store'
import type { ProjectScript } from '../types'
import { deleteScript, runScript, scriptCommandId, stopScript } from '../utils'
import { ScriptDialog } from './script-dialog'
import { ScriptIcon } from './script-icon'

type ScriptRowProps = { project: Project; script: ProjectScript; canRun: boolean; onEdit: () => void }

const ScriptRow = ({ project, script, canRun, onEdit }: ScriptRowProps) => {
  const { t } = useLingui()
  const status = useScripts((state) => state.runs[script.id]?.status ?? null)

  const handleRun = () => runScript(project, script)

  const handleStop = () => void stopScript(script.id)

  const isActive = status === 'running' || status === 'stopping'
  const { name } = script
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <li className='group/script flex min-h-11 items-center gap-2.5 rounded-md px-2 py-1.5 hover:bg-sidebar-accent'>
          <ScriptIcon
            id={script.icon}
            className={cn('size-4 shrink-0 text-muted-foreground', isActive && 'text-foreground')}
          />
          <div className='flex min-w-0 flex-1 flex-col'>
            <span className='truncate text-[13px] text-foreground'>{script.name}</span>
            <span title={script.command} className='truncate font-mono text-[11px] text-muted-foreground'>
              {script.command.split('\n')[0]}
            </span>
          </div>
          {script.shortcut ? (
            <ComboKeys combo={script.shortcut} className='shrink-0 bg-transparent text-muted-foreground' />
          ) : null}
          <IconTooltip label={t`Edit`}>
            <button
              type='button'
              aria-label={t`Edit ${name}`}
              onClick={onEdit}
              className='icon-action size-6! opacity-0 focus-ring group-hover/script:opacity-100 focus-visible:opacity-100'
            >
              <PencilIcon />
            </button>
          </IconTooltip>
          {canRun ? (
            isActive ? (
              <IconTooltip label={status === 'stopping' ? t`Stopping` : t`Stop`}>
                <button
                  type='button'
                  aria-label={status === 'stopping' ? t`Stopping ${name}` : t`Stop ${name}`}
                  disabled={status === 'stopping'}
                  onClick={handleStop}
                  className='icon-action size-6! text-foreground focus-ring'
                >
                  {status === 'stopping' ? <Spinner className='size-3.5' /> : <SquareIcon className='fill-current' />}
                </button>
              </IconTooltip>
            ) : (
              <IconTooltip label={t`Run`} command={scriptCommandId(script.id)}>
                <button
                  type='button'
                  aria-label={t`Run ${name}`}
                  onClick={handleRun}
                  className='icon-action size-6! focus-ring'
                >
                  <PlayIcon className='fill-current' />
                </button>
              </IconTooltip>
            )
          ) : null}
        </li>
      </ContextMenuTrigger>
      <ContextMenuContent className='min-w-40'>
        {canRun ? (
          <>
            <ContextMenuItem onSelect={handleRun}>
              {isActive ? <RotateCwIcon /> : <PlayIcon />}
              {isActive ? <Trans>Restart</Trans> : <Trans>Run</Trans>}
            </ContextMenuItem>
            {isActive ? (
              <ContextMenuItem onSelect={handleStop}>
                <SquareIcon />
                <Trans>Stop</Trans>
              </ContextMenuItem>
            ) : null}
            <ContextMenuSeparator />
          </>
        ) : null}
        <ContextMenuItem onSelect={onEdit}>
          <PencilIcon />
          <Trans>Edit…</Trans>
        </ContextMenuItem>
        <ContextMenuItem variant='destructive' onSelect={() => deleteScript(project.id, script)}>
          <Trash2Icon />
          <Trans>Delete</Trans>
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  )
}

type Editing = { script: ProjectScript | null }

type ScriptListProps = { project: Project; canRun: boolean }

export const ScriptList = ({ project, canRun }: ScriptListProps) => {
  const { t } = useLingui()
  const [editing, setEditing] = useState<Editing | null>(null)

  const scripts = project.scripts ?? []
  const { name } = project
  return (
    <>
      {scripts.length === 0 ? (
        <div className='flex flex-col gap-1 px-2 py-3 text-[12px] text-muted-foreground'>
          <p className='text-[13px] text-foreground'>
            <Trans>No scripts yet</Trans>
          </p>
          <p>
            <Trans>
              Save the commands you run often in {name}, like <code className='font-mono'>pnpm dev</code> or{' '}
              <code className='font-mono'>cargo test</code>. Each runs in a terminal tab of its own, with one click or a
              shortcut.
            </Trans>
          </p>
        </div>
      ) : (
        <ul aria-label={t`Scripts of ${name}`} className='flex flex-col gap-0.5'>
          {scripts.map((script) => (
            <ScriptRow
              key={script.id}
              project={project}
              script={script}
              canRun={canRun}
              onEdit={() => setEditing({ script })}
            />
          ))}
        </ul>
      )}
      <button
        type='button'
        onClick={() => setEditing({ script: null })}
        className='flex h-8 items-center gap-2 rounded-md px-2 text-[13px] text-muted-foreground focus-ring hover:bg-sidebar-accent hover:text-foreground'
      >
        <PlusIcon className='size-4' />
        <Trans>Add project script</Trans>
      </button>
      {editing ? (
        <ScriptDialog projectId={project.id} script={editing.script} onClose={() => setEditing(null)} />
      ) : null}
    </>
  )
}
