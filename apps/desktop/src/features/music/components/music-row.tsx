import { useLingui } from '@lingui/react/macro'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { useRail } from '@/features/sidebar/store'
import { ipc } from '@/lib/ipc'
import { ChevronUpIcon, SkipForwardIcon } from 'lucide-react'
import { sendMusic } from '../utils'
import { MusicTitle } from './music-title'
import { PlayButton } from './play-button'

export const MusicRow = ({ canOpen }: { canOpen: boolean }) => {
  const { t } = useLingui()
  const toggleMusic = useRail((state) => state.toggleMusic)

  return (
    <div className='flex h-8 items-center gap-1'>
      <PlayButton />
      <MusicTitle className='flex-1 px-1' />
      <IconTooltip label={t`Next track`} side='top'>
        <button
          type='button'
          aria-label={t`Next track`}
          onClick={() => sendMusic(ipc.musicNext())}
          className='icon-action size-7 shrink-0 focus-ring'
        >
          <SkipForwardIcon />
        </button>
      </IconTooltip>
      {canOpen ? (
        <IconTooltip label={t`Open player`} side='top'>
          <button
            type='button'
            aria-label={t`Open player`}
            aria-expanded={false}
            onClick={toggleMusic}
            className='icon-action size-7 shrink-0 focus-ring'
          >
            <ChevronUpIcon />
          </button>
        </IconTooltip>
      ) : null}
    </div>
  )
}
