import { isBreakLayerUp } from '@/features/pomodoro/store'
import { leaveBreak } from '@/features/pomodoro/utils'
import { useTour } from '@/features/tour/store'

export const isAppCovered = () => isBreakLayerUp() || useTour.getState().stops.length > 0

// For a question that has to be answered, such as unsaved files on quitting: under a cover it is out of reach.
export const leaveCovers = () => {
  leaveBreak()
  useTour.getState().end()
}
