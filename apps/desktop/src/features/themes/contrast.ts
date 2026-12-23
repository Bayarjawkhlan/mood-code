import type { Contrast } from '@/features/settings/types'

type Level = Exclude<Contrast, 'system'>

// How much of the text colour goes into borders and quiet text, in percent.
const MIX: Record<Level, { border: number; text: number }> = {
  standard: { border: 0, text: 0 },
  higher: { border: 25, text: 45 },
  highest: { border: 60, text: 80 }
}

const TOKENS = [
  { name: '--border', kind: 'border' },
  { name: '--sidebar-border', kind: 'border' },
  { name: '--muted-foreground', kind: 'text' }
] as const

export const contrastLevel = (contrast: Contrast, systemWantsMore: boolean): Level => {
  if (contrast !== 'system') return contrast
  return systemWantsMore ? 'higher' : 'standard'
}

const moreContrast = () => window.matchMedia('(prefers-contrast: more)')

// Set on <html>, over the theme's own value, so every theme gets it and theme previews keep their real colours.
export const applyContrast = (contrast: Contrast) => {
  const root = document.documentElement
  for (const { name } of TOKENS) root.style.removeProperty(name)
  const mix = MIX[contrastLevel(contrast, moreContrast().matches)]
  if (mix.text === 0) return
  const themed = getComputedStyle(root)
  const values = TOKENS.map(({ name, kind }) => ({ name, value: themed.getPropertyValue(name).trim(), kind }))
  for (const { name, value, kind } of values) {
    if (value) root.style.setProperty(name, `color-mix(in srgb, ${value}, var(--foreground) ${mix[kind]}%)`)
  }
}

export const watchSystemContrast = (current: () => Contrast) => {
  applyContrast(current())
  moreContrast().addEventListener('change', () => applyContrast(current()))
}
