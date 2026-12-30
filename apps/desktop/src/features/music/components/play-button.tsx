import { useLingui } from '@lingui/react/macro'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { PauseIcon, PlayIcon } from 'lucide-react'
import { useMusic } from '../store'
import { isOn, toggleMusicPlaying } from '../utils'

export const PlayButton = () => {
  const { t } = useLingui()
  const isPlaying = useMusic((state) => isOn(state.now.status))

  const label = isPlaying ? t`Pause music` : t`Play music`
  return (
    <IconTooltip label={label} side='top'>
      <button
        type='button'
        aria-label={label}
        onClick={toggleMusicPlaying}
        className='icon-action size-7 shrink-0 text-fg2 focus-ring [&>svg]:size-4'
      >
        {isPlaying ? <PauseIcon /> : <PlayIcon />}
      </button>
    </IconTooltip>
  )
}
