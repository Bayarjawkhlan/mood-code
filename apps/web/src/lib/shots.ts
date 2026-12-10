import manifest from '@/data/shot-manifest.json'
import list from '../../scripts/shots/shots.json'

export const SHOTS = list.shots

export type ShotId = keyof typeof SHOTS

type Size = { width: number; height: number }

export type ShotFiles = Size & { v: string; radius?: number; narrow?: Size }

const ENCODED: Partial<Record<string, ShotFiles>> = manifest

export const shotFiles = (id: ShotId): ShotFiles => {
  const files = ENCODED[id]
  if (!files) throw new Error(`Shot ${id} has no encoded files: run pnpm shots:encode ${id}`)
  return files
}

export const srcSet = (id: string, files: Size & { v: string }, format: 'avif' | 'webp') =>
  ['1x', '2x']
    .map((scale, index) => `/shots/${id}-${scale}.${format}?v=${files.v} ${files.width * (index + 1)}w`)
    .join(', ')

export const shotSizes = (display: number) => `(min-width: ${display + 80}px) ${display}px, calc(100vw - 40px)`
