import { Trans } from '@lingui/react/macro'
import { useSettings } from '@/features/settings/store'
import { NIGHT } from '../constants'

const isNight = (time: number) => {
  const hour = new Date(time).getHours()
  return hour >= NIGHT.from || hour < NIGHT.to
}

export const NightHint = ({ times }: { times: ReadonlyArray<number> }) => {
  const keepAwake = useSettings((state) => state.keepAwake)
  const update = useSettings((state) => state.update)

  if (keepAwake || !times.some(isNight)) return null

  return (
    <p className='text-[12px] text-warn'>
      <Trans>
        This runs at night. A run starts only while this Mac is awake, and with Keep awake off the Mac may fall asleep
        in the middle of one.
      </Trans>{' '}
      <button type='button' onClick={() => update({ keepAwake: true })} className='underline focus-ring'>
        <Trans>Turn on Keep awake</Trans>
      </button>
    </p>
  )
}
