import { t } from '@lingui/core/macro'
import { toast } from 'sonner'
import { useSettings } from '@/features/settings/store'
import { ipc } from '@/lib/ipc'
import type { MusicNow, MusicProblem, MusicTrack, MusicTrouble, TraySpec } from '@/lib/ipc'
import { useMusic } from './store'

export const sendMusic = (action: Promise<void>) => {
  action.catch((error: unknown) => toast.error(t`The music player did not answer`, { description: String(error) }))
}

export const isOn = (status: MusicNow['status']) => status === 'playing' || status === 'waiting' || status === 'held'

export const toggleMusicPlaying = () =>
  sendMusic(isOn(useMusic.getState().now.status) ? ipc.musicPause() : ipc.musicPlay(null))

const trackOf = (rows: ReadonlyArray<MusicTrack>, id: string | null) => rows.find((track) => track.id === id) ?? null

export const useCurrentTrack = () => useMusic((state) => trackOf(state.library.rows, state.now.trackId))

export const problemText = (problem: MusicProblem) => {
  switch (problem) {
    case 'missing':
      return t`The file is gone`
    case 'damaged':
      return t`This file can’t be played`
    case 'offline':
      return t`Not downloaded yet, and there is no connection`
    case 'download':
      return t`The download did not work`
  }
}

export const troubleText = (trouble: MusicTrouble) => {
  switch (trouble) {
    case 'noTracks':
      return t`No tracks to play`
    case 'nothingPlays':
      return t`None of the tracks can be played`
    case 'noOutput':
      return t`No speakers or headphones found`
  }
}

export const trayMusic = (): TraySpec['music'] => {
  const { now, library } = useMusic.getState()
  const track = trackOf(library.rows, now.trackId)
  if (now.status === 'stopped' || !track) return null
  return { title: track.title, toggle: isOn(now.status) ? t`Pause music` : t`Play music`, next: t`Next track` }
}

const loadLibrary = async () => {
  const { library } = await ipc.musicState()
  useMusic.setState({ library })
}

export const watchMusic = () => {
  let hasNow = false
  const report = (error: unknown) => console.error('Could not follow the music player', error)
  const stops = [
    ipc.onMusicNow((now) => {
      hasNow = true
      useMusic.setState({ now })
    }),
    ipc.onMusicLibrary(() => void loadLibrary().catch(report))
  ]
  Promise.all(stops)
    .then(async () => {
      const { now, library } = await ipc.musicState()
      useMusic.setState(hasNow ? { library } : { now, library })
      if (useSettings.getState().musicShown) await ipc.musicOpen()
    })
    .catch(report)
  const unsubscribe = useSettings.subscribe((state, previous) => {
    if (state.musicShown !== previous.musicShown) sendMusic(state.musicShown ? ipc.musicOpen() : ipc.musicStop())
  })
  return () => {
    unsubscribe()
    for (const stop of stops) void stop.then((unlisten) => unlisten())
  }
}
