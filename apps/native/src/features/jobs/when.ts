import type { JobWhen, JobWhenView } from '@mood-code/protocol'

export type WhenForm = { how: JobWhen['type']; wave: number; after: string[]; at: number }

// Starts at what the job has now, so opening the sheet and pressing its button changes nothing by accident.
export function usualWhen({ wave, nextWave, waves, after, startAt }: JobWhenView, nextTime: number): WhenForm {
  const how = startAt !== null ? 'at' : after.length > 0 ? 'after' : 'room'
  return { how, wave: nextWave ?? waves[0]?.wave ?? wave, after, at: startAt ?? nextTime }
}

// Null while something is still to be chosen.
export function jobWhen({ how, wave, after, at }: WhenForm): JobWhen | null {
  switch (how) {
    case 'room':
      return { type: 'room' }
    case 'wave':
      return { type: 'wave', wave }
    case 'after':
      return after.length === 0 ? null : { type: 'after', jobIds: after }
    case 'at':
      return { type: 'at', at }
  }
}
