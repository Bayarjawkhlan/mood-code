import { Plural, Trans, useLingui } from '@lingui/react/macro'
import { Button } from '@/components/ui/button'
import { useEditor } from '@/features/editor/store'
import { viewOf } from '@/features/editor/view'
import { isInside, relativeTo } from '@/features/files/paths'
import { useActiveLocation } from '@/features/workspace/utils'
import { BotIcon, CheckIcon, ChevronDownIcon, ChevronUpIcon, GitMergeIcon } from 'lucide-react'
import { canKeep, leftIn } from '../conflicts'
import { countLeft, markSolved, solveWithAgent, stepConflict, useConflicts } from '../solving'
import { useGitEditor } from '../store'

export const ConflictBar = ({ path }: { path: string }) => {
  const { t } = useLingui()
  const location = useActiveLocation()
  const isRemote = location?.environmentId !== undefined
  const root = location && !isRemote && isInside(location.root, path) ? location.root : null
  const { files } = useConflicts(root)
  const onScreen = useGitEditor((state) => state.onScreen)
  const isFocused = useEditor((state) => state.activePath === path)

  const file = root === null ? undefined : files.find((item) => item.path === relativeTo(root, path))
  const seen = onScreen[path]
  const here = seen?.count ?? (file?.kind === 'bothChanged' ? (file.count ?? 0) : 0)
  if (here === 0 && file?.kind !== 'bothChanged') return null

  const left = file ? leftIn(file, seen) : here
  const all = root === null || !file ? { conflicts: here, files: 1 } : countLeft(root, files, onScreen)
  const total = all.conflicts
  const elsewhere = file ? total - (left ?? 1) : 0
  const step = (by: 1 | -1) => () => {
    const view = isFocused ? viewOf(null) : null
    if (view) stepConflict(view, path, by)
  }
  return (
    <div
      role='group'
      aria-label={t`Conflicts`}
      className='flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-b bg-sidebar px-3 py-1.5 text-xs text-muted-foreground'
    >
      <GitMergeIcon className='size-3.5 shrink-0 text-(--code-warning)' />
      <p role='status' className='min-w-40 flex-1'>
        {here > 0 ? (
          <Plural value={here} one='# conflict in this file.' other='# conflicts in this file.' />
        ) : left === null ? (
          <Trans>Git cannot join the two versions of this file. Put the one you want in place.</Trans>
        ) : left > 0 ? (
          <Trans>
            A line such as {'<<<<<<<'} or {'>>>>>>>'} is left. Take it out by hand.
          </Trans>
        ) : (
          <Trans>No conflicts left in this file.</Trans>
        )}{' '}
        {elsewhere > 0 ? (
          <Trans>
            {total} left in <Plural value={all.files} one='# file' other='# files' />.
          </Trans>
        ) : null}
      </p>
      <div className='flex flex-wrap items-center gap-1'>
        {total > 0 ? (
          <>
            <button
              type='button'
              aria-label={t`Previous conflict`}
              title={t`Previous conflict`}
              onClick={step(-1)}
              className='icon-action size-6! focus-ring'
            >
              <ChevronUpIcon />
            </button>
            <button
              type='button'
              aria-label={t`Next conflict`}
              title={t`Next conflict`}
              onClick={step(1)}
              className='icon-action size-6! focus-ring'
            >
              <ChevronDownIcon />
            </button>
          </>
        ) : null}
        {root !== null && file && canKeep(file, left) ? (
          <Button size='xs' variant='outline' onClick={() => void markSolved(root, path)}>
            <CheckIcon />
            <Trans>Mark as solved</Trans>
          </Button>
        ) : null}
        {location && total > 0 && files.length > 0 ? (
          <Button size='xs' variant='outline' onClick={() => void solveWithAgent(location)}>
            <BotIcon />
            <Trans>Let the agent fix it</Trans>
          </Button>
        ) : null}
      </div>
    </div>
  )
}
