import { FadeIn, FadeOut, LinearTransition } from 'react-native-reanimated'

const DURATION = 250

export const appear = FadeIn.duration(DURATION)

export const disappear = FadeOut.duration(DURATION)

export const reflow = LinearTransition.duration(DURATION)
