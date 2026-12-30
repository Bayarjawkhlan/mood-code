import { useLingui } from '@lingui/react/macro'
import { useEffect, useState } from 'react'
import { Slider } from '@/components/ui/slider'
import { ipc } from '@/lib/ipc'
import { formatLength, positionAt } from '../playlist'
import { useMusic } from '../store'
import { sendMusic, useCurrentTrack } from '../utils'

const STEP_MS = 1000

export const MusicProgress = () => {
  const { t } = useLingui()
  const now = useMusic((state) => state.now)
  const track = useCurrentTrack()
  const [time, setTime] = useState(() => Date.now())
  // Counts only until the player answers, which changes `measuredAt`.
  const [dragged, setDragged] = useState<{ to: number; since: number } | null>(null)

  const isPlaying = now.status === 'playing'
  useEffect(() => {
    if (!isPlaying) return
    const timer = setInterval(() => setTime(Date.now()), STEP_MS)
    return () => clearInterval(timer)
  }, [isPlaying])

  const handleChange = ([next]: Array<number>) => {
    if (next !== undefined) setDragged({ to: next, since: now.measuredAt })
  }

  const handleCommit = ([next]: Array<number>) => {
    if (next !== undefined) sendMusic(ipc.musicSeek(next))
  }

  const seconds = track?.seconds ?? null
  const position = dragged?.since === now.measuredAt ? dragged.to : positionAt(now, seconds, time)
  const end = seconds ?? Math.max(position, 1)
  const at = formatLength(position)
  const length = seconds === null ? '' : formatLength(seconds)
  return (
    <div className='flex items-center gap-2 font-mono text-[10.5px] text-muted-foreground tabular-nums'>
      <span>{at}</span>
      <Slider
        aria-label={t`Position in the track`}
        aria-valuetext={at}
        min={0}
        max={Math.max(1, Math.floor(end))}
        step={1}
        value={[Math.floor(position)]}
        disabled={now.status === 'stopped' || seconds === null}
        onValueChange={handleChange}
        onValueCommit={handleCommit}
        className='h-4 [&_[data-slot=slider-thumb]]:size-2.5 [&_[data-slot=slider-thumb]]:opacity-0 hover:[&_[data-slot=slider-thumb]]:opacity-100 [&_[data-slot=slider-thumb]]:focus-visible:opacity-100'
      />
      <span>{length}</span>
    </div>
  )
}
