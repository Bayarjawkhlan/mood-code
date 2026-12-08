import { Slider } from '@/components/ui/slider'
import { useSettings } from '@/features/settings/store'
import { MAX_SOUND_VOLUME } from '../constants'
import { playNotificationSound } from '../utils'

type SoundVolumeSliderProps = { id: string; describedBy: string }

export const SoundVolumeSlider = ({ id, describedBy }: SoundVolumeSliderProps) => {
  const sound = useSettings((state) => state.notifySound)
  const volume = useSettings((state) => state.notifySoundVolume)
  const update = useSettings((state) => state.update)

  const handleChange = ([next]: Array<number>) => {
    if (next !== undefined) update({ notifySoundVolume: next })
  }

  const handleCommit = ([next]: Array<number>) => {
    if (next !== undefined) playNotificationSound(sound, next)
  }

  return (
    <div className='flex w-44 items-center gap-3'>
      <Slider
        id={id}
        aria-describedby={describedBy}
        min={0}
        max={MAX_SOUND_VOLUME}
        step={5}
        value={[volume]}
        disabled={sound === 'off'}
        onValueChange={handleChange}
        onValueCommit={handleCommit}
      />
      <span className='w-9 shrink-0 text-right text-xs text-muted-foreground tabular-nums'>{volume}%</span>
    </div>
  )
}
