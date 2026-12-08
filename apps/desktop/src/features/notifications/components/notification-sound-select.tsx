import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useSettings } from '@/features/settings/store'
import { useTranslate } from '@/lib/i18n'
import { NOTIFICATION_SOUNDS } from '../constants'
import { playNotificationSound } from '../utils'

type NotificationSoundSelectProps = { id: string; describedBy: string }

export const NotificationSoundSelect = ({ id, describedBy }: NotificationSoundSelectProps) => {
  const translate = useTranslate()
  const sound = useSettings((state) => state.notifySound)
  const volume = useSettings((state) => state.notifySoundVolume)
  const update = useSettings((state) => state.update)

  const handleChange = (next: string) => {
    const option = NOTIFICATION_SOUNDS.find((candidate) => candidate.id === next)
    if (!option) return
    update({ notifySound: option.id })
    playNotificationSound(option.id, volume)
  }

  const current = NOTIFICATION_SOUNDS.find((option) => option.id === sound) ?? NOTIFICATION_SOUNDS[0]
  return (
    <Select value={sound} onValueChange={handleChange}>
      <SelectTrigger id={id} aria-describedby={describedBy} className='w-44 text-[13px]'>
        <SelectValue>{translate(current.label)}</SelectValue>
      </SelectTrigger>
      <SelectContent position='popper' align='end'>
        <SelectGroup>
          {NOTIFICATION_SOUNDS.map((option) => (
            <SelectItem key={option.id} value={option.id} className='text-[13px]'>
              {translate(option.label)}
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  )
}
