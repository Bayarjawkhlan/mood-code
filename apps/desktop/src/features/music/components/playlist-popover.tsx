import { Trans, useLingui } from '@lingui/react/macro'
import { openUrl } from '@tauri-apps/plugin-opener'
import { useMemo } from 'react'
import type { ReactElement } from 'react'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useVirtualRows } from '@/hooks/use-virtual-rows'
import { ipc } from '@/lib/ipc'
import type { MusicTrack } from '@/lib/ipc'
import { cn } from '@/lib/utils'
import { ExternalLinkIcon } from 'lucide-react'
import { formatLength, playableTracks } from '../playlist'
import { useMusic } from '../store'
import { problemText, sendMusic } from '../utils'

const ROW_HEIGHT = 44

export const PlaylistPopover = ({ children }: { children: ReactElement }) => (
  <Popover>
    <PopoverTrigger asChild>{children}</PopoverTrigger>
    <PopoverContent side='right' align='end' className='w-80 gap-0 p-0'>
      <Playlist />
    </PopoverContent>
  </Popover>
)

const Playlist = () => {
  const { t } = useLingui()
  const library = useMusic((state) => state.library)
  const current = useMusic((state) => state.now.trackId)
  const { scrollRef, visible } = useVirtualRows(ROW_HEIGHT)

  const tracks = useMemo(() => playableTracks(library), [library])
  const shown = tracks.slice(visible.first, visible.first + visible.count)
  return (
    <>
      <h3 className='border-b border-line px-3 py-2 label'>
        <Trans>Playlist</Trans>
      </h3>
      <div ref={scrollRef} className='max-h-80 overflow-y-auto overscroll-contain'>
        {tracks.length === 0 ? (
          <p className='p-3 text-[13px] text-muted-foreground'>
            <Trans>No tracks to play</Trans>
          </p>
        ) : (
          <ul aria-label={t`Playlist`} className='relative' style={{ height: tracks.length * ROW_HEIGHT }}>
            {shown.map((track, index) => (
              <PlaylistRow
                key={track.id}
                track={track}
                isCurrent={track.id === current}
                top={(visible.first + index) * ROW_HEIGHT}
              />
            ))}
          </ul>
        )}
      </div>
    </>
  )
}

type PlaylistRowProps = { track: MusicTrack; isCurrent: boolean; top: number }

const PlaylistRow = ({ track, isCurrent, top }: PlaylistRowProps) => {
  const { t } = useLingui()

  const { title, artist, license, source, seconds, problem } = track
  const second = problem ? problemText(problem) : [artist, license].filter(Boolean).join(' · ')
  return (
    <li
      className={cn('absolute inset-x-0 flex items-center gap-2 px-3 hover:bg-raise/60', isCurrent && 'bg-raise')}
      style={{ top, height: ROW_HEIGHT }}
    >
      <button
        type='button'
        aria-current={isCurrent || undefined}
        onClick={() => sendMusic(ipc.musicPlay(track.id))}
        className='flex min-w-0 flex-1 flex-col rounded-[3px] text-left focus-ring'
      >
        <span className={cn('truncate text-[13px] leading-5', isCurrent ? 'text-foreground' : 'text-fg2')}>
          {title}
        </span>
        {second ? <span className='truncate text-[12px] leading-4 text-muted-foreground'>{second}</span> : null}
      </button>
      {source ? (
        <button
          type='button'
          aria-label={t`Open the page of ${title}`}
          title={t`Open the page of ${title}`}
          onClick={() => void openUrl(source).catch(console.error)}
          className='icon-action size-6 shrink-0 focus-ring'
        >
          <ExternalLinkIcon />
        </button>
      ) : null}
      {seconds === null ? null : (
        <span className='shrink-0 font-mono text-[11px] text-muted-foreground tabular-nums'>
          {formatLength(seconds)}
        </span>
      )}
    </li>
  )
}
