import { Plural, Trans, useLingui } from '@lingui/react/macro'
import { Button } from '@/components/ui/button'
import { useEditor } from '@/features/editor/store'
import { viewOf } from '@/features/editor/view'
import { isInside, relativeTo } from '@/features/files/paths'
import { useActiveLocation } from '@/features/workspace/utils'
import { BotIcon, CheckIcon, ChevronDownIcon, ChevronUpIcon, GitMergeIcon } from 'lucide-react'
import { countLeft, markSolved, solveWithAgent, stepConflict, useConflicts } from '../solving'
import { useGitEditor } from '../store'

export const ConflictBar = ({ path }: { path: string }) => {
  const { t } = useLingui()
  const location = useActiveLocation()
  const isRemote = location?.environmentId !== undefined
  const root = location && !isRemote && isInside(location.root, path) ? location.root : null
  const files = useConflicts(root)
  const onScreen = useGitEditor((state) => state.onScreen)
  const isFocused = useEditor((state) => state.activePath === path)

  const here = onScreen[path] ?? 0
  const file = root === null ? undefined : files.find((item) => item.path === relativeTo(root, path))
  if (here === 0 && file?.kind !== 'bothChanged') return null

  const left = root === null ? { conflicts: here, files: 1 } : countLeft(root, files, onScreen)
  const elsewhere = left.conflicts - (file ? here : 0)
  const total = left.conflicts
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
        {here === 0 ? (
          <Trans>No conflicts left in this file.</Trans>
        ) : (
          <Plural value={here} one='# conflict in this file.' other='# conflicts in this file.' />
        )}{' '}
        {elsewhere > 0 ? (
          <Trans>
            {total} left in <Plural value={left.files} one='# file' other='# files' />.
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
        {here === 0 && root !== null ? (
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
