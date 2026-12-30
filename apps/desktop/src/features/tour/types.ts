import type { TOUR_STOPS } from './constants'

export type TourStop = (typeof TOUR_STOPS)[number]

export type Box = { left: number; top: number; width: number; height: number }
