export const THEMES = [
  { id: 'neutral', label: 'Neutral', swatch: 'oklch(0.45 0 0)' },
  { id: 'slate', label: 'Slate', swatch: 'oklch(0.55 0.06 255)' },
  { id: 'blue', label: 'Blue', swatch: 'oklch(0.6 0.17 255)' },
  { id: 'indigo', label: 'Indigo', swatch: 'oklch(0.58 0.17 275)' },
  { id: 'violet', label: 'Violet', swatch: 'oklch(0.6 0.17 295)' },
  { id: 'pink', label: 'Pink', swatch: 'oklch(0.65 0.17 350)' },
  { id: 'rose', label: 'Rose', swatch: 'oklch(0.62 0.18 12)' },
  { id: 'orange', label: 'Orange', swatch: 'oklch(0.68 0.16 45)' },
  { id: 'amber', label: 'Amber', swatch: 'oklch(0.75 0.15 75)' },
  { id: 'lime', label: 'Lime', swatch: 'oklch(0.75 0.17 130)' },
  { id: 'green', label: 'Green', swatch: 'oklch(0.62 0.15 150)' },
  { id: 'emerald', label: 'Emerald', swatch: 'oklch(0.62 0.14 165)' },
  { id: 'teal', label: 'Teal', swatch: 'oklch(0.62 0.12 185)' },
  { id: 'cyan', label: 'Cyan', swatch: 'oklch(0.68 0.13 210)' }
] as const

export type ThemeId = (typeof THEMES)[number]['id']

export const MODES = ['system', 'light', 'dark'] as const

export type Mode = (typeof MODES)[number]

export const ACCESS_OPTIONS = [
  { id: 'readOnly', label: 'Read only', description: 'The agent can read and plan but not change files.' },
  { id: 'edit', label: 'Edit files', description: 'The agent can edit files in the project.' },
  { id: 'full', label: 'Full access', description: 'No sandbox and no approvals. Use with care.' }
] as const
