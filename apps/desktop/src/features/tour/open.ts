import { ipc } from '@/lib/ipc'
import { isIdeWindow } from '@/lib/window'
import { TOUR_PAGE } from './constants'
import { useTour } from './store'

export const openTour = () => {
  if (isIdeWindow) {
    ipc.windowShowPage(TOUR_PAGE).catch((error: unknown) => console.error('Could not open the tour', error))
    return
  }
  useTour.getState().start()
}
