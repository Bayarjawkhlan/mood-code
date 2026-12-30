import { t } from '@lingui/core/macro'
import { open } from '@tauri-apps/plugin-dialog'
import { toast } from 'sonner'
import { isOnBreak } from '@/features/pomodoro/engine'
import { usePomodoro } from '@/features/pomodoro/store'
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

export const useNeedsMusic = () =>
  useMusic(({ library }) => library.rows.length === 0 && library.folder === null && !library.isReading)

export const chooseMusicFolder = async () => {
  try {
    const folder = await open({ directory: true, title: t`Choose your music folder` })
    if (folder !== null) await ipc.musicFolderSet(folder)
  } catch (error) {
    toast.error(t`Could not use this folder`, { description: String(error) })
  }
}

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

let lastLoad = 0

const loadLibrary = async () => {
  lastLoad += 1
  const load = lastLoad
  const { library } = await ipc.musicState()
  if (load === lastLoad) useMusic.setState({ library })
}

export const watchBreaks = () => {
  let isPausedForBreak = false
  return usePomodoro.subscribe(({ phase }, previous) => {
    const isBreak = isOnBreak(phase)
    if (isBreak === isOnBreak(previous.phase)) return
    const { status } = useMusic.getState().now
    if (isBreak) {
      isPausedForBreak = useSettings.getState().pomodoroPausesMusic && isOn(status)
      if (isPausedForBreak) sendMusic(ipc.musicPause())
    } else if (isPausedForBreak) {
      isPausedForBreak = false
      if (status === 'paused') sendMusic(ipc.musicPlay(null))
    }
  })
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
      const { now } = await ipc.musicState()
      if (!hasNow) useMusic.setState({ now })
      await loadLibrary()
      if (useSettings.getState().musicShown) await ipc.musicOpen()
    })
    .catch(report)
  const unsubscribe = useSettings.subscribe((state, previous) => {
    if (state.musicShown !== previous.musicShown) sendMusic(state.musicShown ? ipc.musicOpen() : ipc.musicStop())
  })
  const stopBreaks = watchBreaks()
  return () => {
    unsubscribe()
    stopBreaks()
    for (const stop of stops) void stop.then((unlisten) => unlisten())
  }
}
