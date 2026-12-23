import { Plural, Trans, useLingui } from '@lingui/react/macro'
import { FileIcon } from '@/features/files/components/file-icon'
import { baseName, joinPath } from '@/features/files/paths'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import type { ActiveLocation } from '@/features/workspace/types'
import type { GitConflictFile } from '@/lib/ipc'
import { BotIcon, CheckIcon, Trash2Icon } from 'lucide-react'
import { countLeft, deleteConflicted, leftIn, markSolved, openConflict, solveWithAgent, useConflicts } from '../solving'
import { useGitEditor } from '../store'

const Left = ({ file, count }: { file: GitConflictFile; count: number | null }) => {
  switch (file.kind) {
    case 'deletedByUs':
      return <Trans>deleted by us</Trans>
    case 'deletedByThem':
      return <Trans>deleted by them</Trans>
    case 'other':
      return <Trans>moved or deleted</Trans>
    case 'bothChanged':
      if (count === null) return <Trans>not text</Trans>
      return count === 0 ? <Trans>none left</Trans> : <Plural value={count} one='# conflict' other='# conflicts' />
  }
}

export const ConflictsList = ({ location }: { location: ActiveLocation }) => {
  const { t } = useLingui()
  const { root } = location
  const files = useConflicts(root)
  const onScreen = useGitEditor((state) => state.onScreen)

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
      </div>
      <ul className='flex flex-col'>
        {files.map((file) => {
          const { path } = file
          const name = baseName(path)
          const count = leftIn(root, file, onScreen)
          return (
            <li
              key={path}
              className='flex h-[22px] items-center rounded focus-within:bg-sidebar-accent hover:bg-sidebar-accent'
            >
              <button
                type='button'
                title={path}
                onClick={() => void openConflict(root, { ...file, count })}
                className='flex h-full min-w-0 flex-1 items-center gap-1.5 rounded pl-1 text-left text-xs focus-ring'
              >
                <FileIcon name={name} className='size-3.5' />
                <span className='min-w-0 truncate'>{name}</span>
                <span className='ml-auto shrink-0 pr-1 text-[11px] text-muted-foreground'>
                  <Left file={file} count={count} />
                </span>
              </button>
              {file.kind === 'bothChanged' && count === 0 ? (
                <IconTooltip label={t`Mark as solved`}>
                  <button
                    type='button'
                    aria-label={t`Mark ${name} as solved`}
                    onClick={() => void markSolved(root, joinPath(root, path))}
                    className='icon-action focus-ring'
                  >
                    <CheckIcon />
                  </button>
                </IconTooltip>
              ) : null}
              {file.kind === 'deletedByUs' || file.kind === 'deletedByThem' ? (
                <>
                  <IconTooltip label={t`Delete the file`}>
                    <button
                      type='button'
                      aria-label={t`Delete ${name}`}
                      onClick={() => void deleteConflicted(root, path)}
                      className='icon-action focus-ring'
                    >
                      <Trash2Icon />
                    </button>
                  </IconTooltip>
                  <IconTooltip label={t`Keep the file`}>
                    <button
                      type='button'
                      aria-label={t`Keep ${name}`}
                      onClick={() => void markSolved(root, joinPath(root, path))}
                      className='icon-action focus-ring'
                    >
                      <CheckIcon />
                    </button>
                  </IconTooltip>
                </>
              ) : null}
            </li>
          )
        })}
      </ul>
    </section>
  )
}
