import manifest from '@/data/shot-manifest.json'
import list from '../../scripts/shots/shots.json'

export const SHOTS = list.shots

export type ShotId = keyof typeof SHOTS

export type ShotFiles = { width: number; height: number; v: string }

const ENCODED: Partial<Record<string, ShotFiles>> = manifest

export const shotFiles = (id: ShotId): ShotFiles | undefined => ENCODED[id]

export const srcSet = (id: string, files: ShotFiles, format: 'avif' | 'webp') =>
  ['1x', '2x']
    .map((scale, index) => `/shots/${id}-${scale}.${format}?v=${files.v} ${files.width * (index + 1)}w`)
    .join(', ')

export const shotSizes = (display: number) => `(min-width: ${display + 80}px) ${display}px, calc(100vw - 40px)`
