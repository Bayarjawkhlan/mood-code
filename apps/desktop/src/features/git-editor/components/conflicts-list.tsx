import { Plural, Trans, useLingui } from '@lingui/react/macro'
import { FileIcon } from '@/features/files/components/file-icon'
import { baseName, joinPath } from '@/features/files/paths'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import type { ActiveLocation } from '@/features/workspace/types'
import type { GitConflictFile, GitConflicts } from '@/lib/ipc'
import { BotIcon, CheckIcon, Trash2Icon } from 'lucide-react'
import { canDelete, canKeep, leftIn } from '../conflicts'
import { countLeft, deleteConflicted, markSolved, openConflict, solveWithAgent, useConflicts } from '../solving'
import { useGitEditor } from '../store'

type LeftProps = { file: GitConflictFile; count: number | null; sides: GitConflicts['sides'] }

const Left = ({ file, count, sides: { ours, theirs } }: LeftProps) => {
  switch (file.kind) {
    case 'deletedByUs':
      return ours === null ? <Trans>deleted by us</Trans> : <Trans>deleted in {ours}</Trans>
    case 'deletedByThem':
      return theirs === null ? <Trans>deleted by them</Trans> : <Trans>deleted in {theirs}</Trans>
    case 'other':
      return file.isOnDisk ? <Trans>moved on one side</Trans> : <Trans>moved or deleted</Trans>
    case 'bothChanged':
      if (!file.isOnDisk) return <Trans>moved or deleted</Trans>
      if (count === null) return <Trans>both changed · not text</Trans>
      return count === 0 ? (
        <Trans>both changed · none left</Trans>
      ) : (
        <Trans>
          both changed · <Plural value={count} one='# conflict' other='# conflicts' />
        </Trans>
      )
  }
}

export const ConflictsList = ({ location }: { location: ActiveLocation }) => {
  const { t } = useLingui()
  const { root } = location
  const { sides, files } = useConflicts(root)
  const onScreen = useGitEditor((state) => state.onScreen)
  const hasBar = useGitEditor((state) => state.unfinished?.root === root)

  if (files.length === 0) return null

  const { conflicts } = countLeft(root, files, onScreen)
  return (
    <section aria-label={t`Conflicts`} className='flex flex-col'>
      <div className='flex h-6 items-center gap-1.5 px-1 text-[11px] font-medium tracking-wide text-muted-foreground uppercase'>
        <span className='truncate'>
          <Trans>Conflicts</Trans>
        </span>
        <span className='rounded-sm bg-sidebar-accent px-1.5 text-[10px] text-foreground tabular-nums'>
          {conflicts}
        </span>
        {hasBar ? null : (
          <IconTooltip label={t`Let the agent fix it`}>
            <button
              type='button'
              aria-label={t`Let the agent fix it`}
              onClick={() => void solveWithAgent(location)}
              className='ml-auto icon-action focus-ring'
            >
              <BotIcon />
            </button>
          </IconTooltip>
        )}
      </div>
      <ul className='flex flex-col'>
        {files.map((file) => {
          const { path } = file
          const name = baseName(path)
          const folder = path.slice(0, Math.max(0, path.length - name.length - 1))
          const count = leftIn(file, onScreen[joinPath(root, path)])
          return (
            <li
              key={path}
              className='flex h-10 items-center rounded focus-within:bg-sidebar-accent hover:bg-sidebar-accent'
            >
              <button
                type='button'
                title={path}
                disabled={!file.isOnDisk}
                onClick={() => void openConflict(root, file)}
                className='flex h-full min-w-0 flex-1 items-center gap-1.5 rounded pl-1 text-left text-xs focus-ring'
              >
                <FileIcon name={name} className='size-3.5' />
                <span className='flex min-w-0 flex-col'>
                  <span className='flex min-w-0 items-baseline gap-1.5'>
                    <span className='max-w-full shrink-0 truncate'>{name}</span>
                    {folder ? (
                      <span className='min-w-0 truncate text-[11px] text-muted-foreground'>{folder}</span>
                    ) : null}
                  </span>
                  <span className='truncate text-[11px] text-muted-foreground'>
                    <Left file={file} count={count} sides={sides} />
                  </span>
                </span>
              </button>
              {canDelete(file) ? (
                <IconTooltip label={t`Delete the file`}>
                  <button
                    type='button'
                    aria-label={t`Delete ${name}`}
                    onClick={() => void deleteConflicted(root, file)}
                    className='icon-action focus-ring'
                  >
                    <Trash2Icon />
                  </button>
                </IconTooltip>
              ) : null}
              {canKeep(file, count) ? (
                <IconTooltip label={canDelete(file) ? t`Keep the file` : t`Mark as solved`}>
                  <button
                    type='button'
                    aria-label={canDelete(file) ? t`Keep ${name}` : t`Mark ${name} as solved`}
                    onClick={() => void markSolved(root, joinPath(root, path))}
                    className='icon-action focus-ring'
                  >
                    <CheckIcon />
                  </button>
                </IconTooltip>
              ) : null}
            </li>
          )
        })}
      </ul>
    </section>
  )
}
