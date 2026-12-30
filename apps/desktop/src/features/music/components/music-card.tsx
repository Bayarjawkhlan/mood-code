import { useLingui } from '@lingui/react/macro'
import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Slider } from '@/components/ui/slider'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { useRail } from '@/features/sidebar/store'
import { ipc } from '@/lib/ipc'
import { cn } from '@/lib/utils'
import {
  ChevronDownIcon,
  ListMusicIcon,
  MusicIcon,
  ShuffleIcon,
  SkipBackIcon,
  SkipForwardIcon,
  Volume2Icon,
  VolumeXIcon
} from 'lucide-react'
import { useMusic } from '../store'
import { sendMusic } from '../utils'
import { MusicProgress } from './music-progress'
import { MusicTitle } from './music-title'
import { PlayButton } from './play-button'
import { PlaylistPopover } from './playlist-popover'

export const MusicCard = () => {
  const { t } = useLingui()
  const toggleMusic = useRail((state) => state.toggleMusic)
  const shuffle = useMusic((state) => state.now.shuffle)

  return (
    <div className='flex flex-col gap-1.5 py-1'>
      <div className='flex items-center gap-2.5'>
        <Cover />
        <MusicTitle hasArtist className='flex-1' />
        <CardButton label={t`Fold player`} isExpanded onClick={toggleMusic} className='self-start'>
          <ChevronDownIcon />
        </CardButton>
      </div>
      <MusicProgress />
      <div className='flex items-center justify-between'>
        <CardButton
          label={shuffle ? t`Turn shuffle off` : t`Shuffle`}
          isPressed={shuffle}
          onClick={() => sendMusic(ipc.musicShuffleSet(!shuffle))}
        >
          <ShuffleIcon />
        </CardButton>
        <CardButton label={t`Previous track`} onClick={() => sendMusic(ipc.musicPrevious())}>
          <SkipBackIcon />
        </CardButton>
        <PlayButton />
        <CardButton label={t`Next track`} onClick={() => sendMusic(ipc.musicNext())}>
          <SkipForwardIcon />
        </CardButton>
        <VolumeButton />
        <PlaylistPopover>
          <button type='button' aria-label={t`Playlist`} title={t`Playlist`} className='icon-action size-7 focus-ring'>
            <ListMusicIcon />
          </button>
        </PlaylistPopover>
      </div>
    </div>
  )
}

type CardButtonProps = {
  label: string
  isPressed?: boolean
  isExpanded?: boolean
  onClick: () => void
  className?: string
  children: ReactNode
}

const CardButton = ({ label, isPressed, isExpanded, onClick, className, children }: CardButtonProps) => (
  <IconTooltip label={label} side='top'>
    <button
      type='button'
      aria-label={label}
      aria-pressed={isPressed}
      aria-expanded={isExpanded}
      onClick={onClick}
      className={cn('icon-action size-7 shrink-0 focus-ring', isPressed && 'text-signal hover:text-signal', className)}
    >
      {children}
    </button>
  </IconTooltip>
)

const Cover = () => {
  const trackId = useMusic((state) => state.now.trackId)
  // The picture sits in the file, so a track that was just downloaded has one only now.
  const isWaiting = useMusic((state) => state.now.status === 'waiting')
  const isListed = useMusic((state) => state.library.rows.some((track) => track.id === state.now.trackId))
  const [cover, setCover] = useState<{ id: string; url: string } | null>(null)

  useEffect(() => {
    if (trackId === null || isWaiting || !isListed) return
    let isCurrent = true
    ipc
      .musicCover(trackId)
      .then((url) => {
        if (isCurrent) setCover(url === null ? null : { id: trackId, url })
      })
      .catch((error: unknown) => console.error('Could not read the cover', error))
    return () => {
      isCurrent = false
    }
  }, [trackId, isWaiting, isListed])

  return cover && cover.id === trackId ? (
    <img src={cover.url} alt='' className='size-12 shrink-0 rounded-[3px] object-cover' />
  ) : (
    <span
      aria-hidden
      className='flex size-12 shrink-0 items-center justify-center rounded-[3px] bg-raise text-muted-foreground'
    >
      <MusicIcon className='size-5' />
    </span>
  )
}

const VolumeButton = () => {
  const { t } = useLingui()
  const volume = useMusic((state) => state.now.volume)
  const [dragged, setDragged] = useState<number | null>(null)

  const handleChange = ([next]: Array<number>) => {
    if (next === undefined) return
    setDragged(next)
    sendMusic(ipc.musicVolumeSet(next / 100))
  }

  const percent = dragged ?? Math.round(volume * 100)
  return (
    <Popover onOpenChange={() => setDragged(null)}>
      <PopoverTrigger asChild>
        <button type='button' aria-label={t`Volume`} title={t`Volume`} className='icon-action size-7 focus-ring'>
          {percent === 0 ? <VolumeXIcon /> : <Volume2Icon />}
        </button>
      </PopoverTrigger>
      <PopoverContent side='top' className='flex w-52 flex-row items-center gap-3 p-3'>
        <Slider aria-label={t`Volume`} min={0} max={100} step={5} value={[percent]} onValueChange={handleChange} />
        <span className='w-9 shrink-0 text-right text-xs text-muted-foreground tabular-nums'>{percent}%</span>
      </PopoverContent>
    </Popover>
  )
}
