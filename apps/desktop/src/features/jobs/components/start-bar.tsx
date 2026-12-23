import { Plural, Trans } from '@lingui/react/macro'
import { Button } from '@/components/ui/button'
import { PlayIcon } from 'lucide-react'
import type { BoardColumn } from '../board'
import { useJobDialogs } from '../dialogs'

// `pending` is the column as it is shown, so a search or a project filter narrows what can be started.
export const StartBar = ({ pending }: { pending: BoardColumn | undefined }) => {
  const picked = useJobDialogs((state) => state.picked)
  const clearPicked = useJobDialogs((state) => state.clearPicked)
  const setStarting = useJobDialogs((state) => state.setStarting)

  const ids = pending?.groups.flatMap(({ jobs }) => jobs.map(({ job }) => job.id)) ?? []
  const chosen = ids.filter((id) => picked.has(id))
  if (ids.length === 0) return null
  if (chosen.length === 0)
    return (
      <Button
        size='xs'
        variant='outline'
        onClick={() => setStarting({ offered: ids, ticked: null })}
        className='w-fit shrink-0'
      >
        <PlayIcon data-icon='inline-start' />
        <Trans>Start jobs…</Trans>
      </Button>
    )
  return (
    <div className='flex shrink-0 flex-wrap items-center gap-1.5'>
      <Button size='xs' onClick={() => setStarting({ offered: ids, ticked: chosen })}>
        <PlayIcon data-icon='inline-start' />
        <Plural value={chosen.length} one='Start # job…' other='Start # jobs…' />
      </Button>
      <Button size='xs' variant='ghost' onClick={clearPicked}>
        <Trans>Clear selection</Trans>
      </Button>
    </div>
  )
}
