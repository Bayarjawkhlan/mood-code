import type { SnoozePreset } from '@/features/workspace/types'
import { resolveSnoozePreset } from '@/features/workspace/utils'

// Soonest first, as the menu lists them; options with no wake now (a passed Today) go last.
export const sortPresets = (presets: ReadonlyArray<SnoozePreset>, now: Date) =>
  presets
    .map((preset) => ({ preset, until: resolveSnoozePreset(preset, now)?.until ?? Number.POSITIVE_INFINITY }))
    .sort((a, b) => a.until - b.until)
    .map((entry) => entry.preset)
