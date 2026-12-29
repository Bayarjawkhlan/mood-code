import { Trans, useLingui } from '@lingui/react/macro'
import { Button } from '@/components/ui/button'
import { baseName } from '@/features/files/paths'
import { formatSize } from '@/features/worktrees/names'
import { cancelRemoteLoad, loadRemoteFile, useLoads } from '../remote'

type RemoteLoadProps = { path: string; size: number }

export const RemoteLoad = ({ path, size }: RemoteLoadProps) => {
  const { t } = useLingui()
  const load = useLoads((state) => state.loads[path])

  const name = baseName(path)
  const total = formatSize(size)
  if (load === undefined || load.error !== null) {
    const reason = load?.error ?? null
    return (
      <div className='flex size-full flex-col items-center justify-center gap-3 p-6 text-center text-[13px] text-muted-foreground'>
        {reason === null ? (
          <Trans>This file is on another computer.</Trans>
        ) : (
          <Trans>Could not load it: {reason}</Trans>
        )}
        <Button type='button' size='sm' variant='outline' onClick={() => void loadRemoteFile(path, size)}>
          <Trans>Load {total}</Trans>
        </Button>
      </div>
    )
  }
  const loaded = formatSize(load.bytes)
  return (
    <div className='flex size-full flex-col items-center justify-center gap-3 p-6 text-center text-[13px] text-muted-foreground tabular-nums'>
      <Trans>
        {loaded} of {total}
      </Trans>
      <div
        role='progressbar'
        aria-label={t`Loading ${name}`}
        aria-valuemin={0}
        aria-valuemax={size}
        aria-valuenow={load.bytes}
        className='h-1 w-full max-w-56 overflow-hidden rounded-full bg-raise'
      >
        <div className='h-full bg-signal' style={{ width: `${size === 0 ? 0 : (load.bytes / size) * 100}%` }} />
      </div>
      <Button type='button' size='sm' variant='ghost' onClick={() => cancelRemoteLoad(path)}>
        <Trans>Cancel</Trans>
      </Button>
    </div>
  )
}
