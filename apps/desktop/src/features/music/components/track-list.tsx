import { Trans, useLingui } from '@lingui/react/macro'
import { useMemo, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { SettingsGroupHeading } from '@/features/settings/components/settings-card'
import { RowButton } from '@/features/sidebar/components/row-button'
import { startPlaceDrag } from '@/features/sidebar/place-drag'
import type { DropMark } from '@/features/sidebar/store'
import { useVirtualRows } from '@/hooks/use-virtual-rows'
import { ipc } from '@/lib/ipc'
import type { MusicTrack } from '@/lib/ipc'
import { cn } from '@/lib/utils'
import { ArrowDownIcon, ArrowUpIcon, GripVerticalIcon } from 'lucide-react'
import { formatLength, placeTrack } from '../playlist'
import { useMusic } from '../store'
import { problemText, sendMusic } from '../utils'

const ROW_HEIGHT = 48
const ROW_ATTRIBUTE = 'data-track-id'

const saveOrder = (ids: ReadonlyArray<string>) => sendMusic(ipc.musicOrderSet(ids))

export const TrackList = () => {
  const { t } = useLingui()
  const rows = useMusic((state) => state.library.rows)

  return (
    <section aria-label={t`Playlist`} className='flex flex-col gap-2'>
      <SettingsGroupHeading>
        <Trans>Playlist</Trans>
      </SettingsGroupHeading>
      {rows.length === 0 ? (
        <p className='py-3 text-[13px] text-muted-foreground'>
          <Trans>No tracks yet. Choose a music folder above.</Trans>
        </p>
      ) : (
        <>
          <div className='flex items-center justify-between gap-4'>
            <p className='text-[12.5px] text-muted-foreground'>
              <Trans>Drag the tracks into the order they play in. Turn off the ones you don’t want to hear.</Trans>
            </p>
            <Button variant='ghost' size='sm' onClick={() => sendMusic(ipc.musicOrderReset())}>
              <Trans>Reset order</Trans>
            </Button>
          </div>
          <TrackRows rows={rows} />
        </>
      )}
    </section>
  )
}

// Mounted only once there are rows: `useVirtualRows` looks for its scroller a single time.
const TrackRows = ({ rows }: { rows: ReadonlyArray<MusicTrack> }) => {
  const { t } = useLingui()
  const defaultsOn = useMusic((state) => state.library.defaultsOn)
  const [mark, setMark] = useState<DropMark | null>(null)
  const { scrollRef, visible, scrollTo } = useVirtualRows(ROW_HEIGHT)

  const ids = useMemo(() => rows.map((track) => track.id), [rows])

  const handleDrag = (id: string) => (event: React.PointerEvent) =>
    startPlaceDrag(event, {
      id,
      attribute: ROW_ATTRIBUTE,
      canLandOn: () => true,
      onMark: setMark,
      onPlace: (over) => saveOrder(placeTrack(ids, id, over.id, over.side))
    })

  const handleMove = (index: number, by: -1 | 1) => {
    const id = ids[index]
    const target = ids[index + by]
    if (id === undefined || target === undefined) return
    saveOrder(placeTrack(ids, id, target, by === -1 ? 'before' : 'after'))
    scrollTo(index + by)
  }

  return (
    <div ref={scrollRef} className='max-h-[30rem] overflow-y-auto overscroll-contain border-y border-line'>
      <ul aria-label={t`Tracks`} className='relative' style={{ height: rows.length * ROW_HEIGHT }}>
        {rows.slice(visible.first, visible.first + visible.count).map((track, offset) => {
          const index = visible.first + offset
          return (
            <TrackRow
              key={track.id}
              track={track}
              top={index * ROW_HEIGHT}
              isSilent={!track.isOn || (track.isDefault && !defaultsOn)}
              mark={mark?.id === track.id ? mark.side : null}
              canMoveUp={index > 0}
              canMoveDown={index < rows.length - 1}
              onMove={(by) => handleMove(index, by)}
              onPointerDown={handleDrag(track.id)}
            />
          )
        })}
      </ul>
    </div>
  )
}

type TrackRowProps = {
  track: MusicTrack
  top: number
  isSilent: boolean
  mark: DropMark['side'] | null
  canMoveUp: boolean
  canMoveDown: boolean
  onMove: (by: -1 | 1) => void
  onPointerDown: (event: React.PointerEvent) => void
}

const TrackRow = ({ track, top, isSilent, mark, canMoveUp, canMoveDown, onMove, onPointerDown }: TrackRowProps) => {
  const { t } = useLingui()

  const { id, title, artist, seconds, isOn, problem } = track
  return (
    <li
      {...{ [ROW_ATTRIBUTE]: id }}
      style={{ top, height: ROW_HEIGHT }}
      className={cn(
        'group/track absolute inset-x-0 flex items-center gap-2 pr-1 hover:bg-raise/60',
        mark === 'before' && 'before:absolute before:inset-x-0 before:-top-px before:h-0.5 before:bg-signal',
        mark === 'after' && 'after:absolute after:inset-x-0 after:-bottom-px after:h-0.5 after:bg-signal'
      )}
    >
      <span
        aria-hidden
        onPointerDown={onPointerDown}
        className='flex h-full w-7 shrink-0 cursor-grab touch-none items-center justify-center text-muted-foreground'
      >
        <GripVerticalIcon className='size-4' />
      </span>
      <span className={cn('flex min-w-0 flex-1 flex-col', isSilent && 'opacity-60')}>
        <span className='truncate text-[13px] leading-5'>{title}</span>
        {problem ? (
          <span className='truncate text-[12px] leading-4 text-warn'>{problemText(problem)}</span>
        ) : artist ? (
          <span className='truncate text-[12px] leading-4 text-muted-foreground'>{artist}</span>
        ) : null}
      </span>
      <span className='flex shrink-0 opacity-0 group-focus-within/track:opacity-100 group-hover/track:opacity-100'>
        <RowButton label={t`Move ${title} up`} disabled={!canMoveUp} onClick={() => onMove(-1)}>
          <ArrowUpIcon />
        </RowButton>
        <RowButton label={t`Move ${title} down`} disabled={!canMoveDown} onClick={() => onMove(1)}>
          <ArrowDownIcon />
        </RowButton>
      </span>
      <span className='w-12 shrink-0 text-right font-mono text-[11px] text-muted-foreground tabular-nums'>
        {seconds === null ? '' : formatLength(seconds)}
      </span>
      <Switch
        aria-label={t`Play ${title}`}
        checked={isOn}
        onCheckedChange={(checked) => sendMusic(ipc.musicTrackSet(id, checked))}
      />
    </li>
  )
}
