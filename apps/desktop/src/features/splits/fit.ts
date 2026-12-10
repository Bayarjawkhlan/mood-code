import { MIN_SPLIT_WIDTH } from './constants'

// An unmeasured card (null) never refuses, so a split can open before the splits view first lays out.
export const splitsFit = (count: number, areaWidth: number | null) =>
  count <= 1 || areaWidth === null || areaWidth / count >= MIN_SPLIT_WIDTH
