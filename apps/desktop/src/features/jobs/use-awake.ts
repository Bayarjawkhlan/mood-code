import { useSettings } from '@/features/settings/store'
import { KEEP_AWAKE_AHEAD_MS } from './constants'
import { useOnBattery } from './use-battery'

// `at` is null for right now, where it matters once the jobs have started.
export const useAwake = (at: number | null, now: number) => {
  const keepAwake = useSettings((state) => state.keepAwake)
  const isOnBattery = useOnBattery(true)

  const isFar = at !== null && at - now > KEEP_AWAKE_AHEAD_MS
  return { keepAwake, isOnBattery, isFar, mayStop: !keepAwake || isOnBattery || isFar }
}
