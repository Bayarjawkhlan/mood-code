import type { MusicLibrary, MusicNow } from '@/lib/ipc'

export const positionAt = (now: MusicNow, seconds: number | null, time: number) => {
  const passed = now.status === 'playing' ? Math.max(0, time - now.measuredAt) / 1000 : 0
  return Math.min(now.position + passed, seconds ?? Number.POSITIVE_INFINITY)
}

export const formatLength = (seconds: number) => {
  const whole = Math.max(0, Math.floor(seconds))
  const hours = Math.floor(whole / 3600)
  const minutes = Math.floor((whole % 3600) / 60)
  const rest = String(whole % 60).padStart(2, '0')
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, '0')}:${rest}` : `${minutes}:${rest}`
}

export const playableTracks = ({ rows, defaultsOn }: Pick<MusicLibrary, 'rows' | 'defaultsOn'>) =>
  rows.filter((track) => track.isOn && (defaultsOn || !track.isDefault))

export const placeTrack = (ids: ReadonlyArray<string>, id: string, targetId: string, side: 'before' | 'after') => {
  if (id === targetId || !ids.includes(id) || !ids.includes(targetId)) return [...ids]
  const rest = ids.filter((item) => item !== id)
  rest.splice(rest.indexOf(targetId) + (side === 'before' ? 0 : 1), 0, id)
  return rest
}
