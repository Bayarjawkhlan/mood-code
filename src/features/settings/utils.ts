import type { Mode, ThemeId } from './constants'

export const applyAppearance = (theme: ThemeId, mode: Mode) => {
  const root = document.documentElement
  root.dataset.theme = theme
  const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches
  root.classList.toggle('dark', mode === 'dark' || (mode === 'system' && prefersDark))
}

export const resolvedMode = (mode: Mode): 'light' | 'dark' =>
  mode === 'system' ? (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : mode
