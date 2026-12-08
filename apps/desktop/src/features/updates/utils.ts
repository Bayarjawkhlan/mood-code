import { t } from '@lingui/core/macro'
import { toast } from 'sonner'
import { useSettings, useSettingsDialog } from '@/features/settings/store'
import { ipc } from '@/lib/ipc'
import type { AppAbout, UpdateInfo } from '@/lib/ipc'
import { AUTO_CHECK_INTERVAL_MS, MIN_CHECK_GAP_MS } from './constants'
import { useUpdates } from './store'
import type { UpdateStatus, UpdateStep } from './types'

let aboutRequest: Promise<AppAbout> | null = null

export const loadAbout = () => {
  aboutRequest ??= ipc
    .appAbout()
    .then((about) => {
      useUpdates.setState({ about })
      return about
    })
    .catch((error: unknown) => {
      aboutRequest = null
      throw error
    })
  return aboutRequest
}

const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error))

const fail = (error: unknown, step: UpdateStep, update: UpdateInfo | null) =>
  useUpdates.setState({ status: { kind: 'error', message: errorMessage(error), step, update } })

const isBusy = (status: UpdateStatus) =>
  status.kind === 'checking' || status.kind === 'downloading' || status.kind === 'ready' || status.kind === 'installing'

const announce = (update: UpdateInfo) => {
  const { skippedUpdateVersion, update: save } = useSettings.getState()
  if (skippedUpdateVersion === update.version) return
  save({ skippedUpdateVersion: update.version })
  const { version } = update
  toast(t`Mood Code ${version} is available`, {
    id: 'update-available',
    duration: 15_000,
    // The open settings dialog sets pointer-events: none on <body>, which the toaster inherits.
    className: 'pointer-events-auto',
    action: {
      label: t({ message: 'View', context: 'button' }),
      onClick: () => useSettingsDialog.getState().open('about')
    }
  })
}

let checking: Promise<void> | null = null

const runCheck = async (automatic: boolean) => {
  const about = await loadAbout()
  const { status, lastCheckedAt } = useUpdates.getState()
  if (about.updates !== 'ready' || isBusy(status)) return
  if (automatic && lastCheckedAt !== null && Date.now() - lastCheckedAt < MIN_CHECK_GAP_MS) return

  useUpdates.setState({ status: { kind: 'checking' } })
  try {
    const update = await ipc.updateCheck()
    const checkedAt = Date.now()
    useUpdates.setState({
      lastCheckedAt: checkedAt,
      status: update ? { kind: 'available', update } : { kind: 'upToDate', checkedAt }
    })
    if (update && automatic) announce(update)
  } catch (error) {
    // A failed background check (offline, no release yet) stays quiet; the next one may work.
    if (automatic) {
      console.error('Could not check for updates', error)
      useUpdates.setState({ status })
    } else fail(error, 'check', null)
  }
}

export const checkForUpdates = ({ automatic }: { automatic: boolean }) => {
  checking ??= runCheck(automatic)
    .catch((error: unknown) => console.error('Could not check for updates', error))
    .finally(() => {
      checking = null
    })
  return checking
}

export const downloadUpdate = async (update: UpdateInfo) => {
  useUpdates.setState({ status: { kind: 'downloading', update, downloaded: 0, total: null } })
  try {
    await ipc.updateDownload(({ downloaded, total }) =>
      useUpdates.setState({ status: { kind: 'downloading', update, downloaded, total } })
    )
    useUpdates.setState({ status: { kind: 'ready', update } })
  } catch (error) {
    fail(error, 'download', update)
  }
}

export const installUpdate = async (update: UpdateInfo) => {
  useUpdates.setState({ status: { kind: 'installing', update } })
  try {
    await ipc.updateInstall()
  } catch (error) {
    fail(error, 'install', update)
  }
}

export const retryUpdate = (status: Extract<UpdateStatus, { kind: 'error' }>) => {
  if (status.update === null || status.step === 'check') {
    useUpdates.setState({ status: { kind: 'idle' } })
    return checkForUpdates({ automatic: false })
  }
  return status.step === 'download' ? downloadUpdate(status.update) : installUpdate(status.update)
}

export const openAboutAndCheck = () => {
  useSettingsDialog.getState().open('about')
  void checkForUpdates({ automatic: false })
}

export const watchUpdates = () => {
  const run = () => {
    if (useSettings.getState().autoCheckUpdates) void checkForUpdates({ automatic: true })
  }
  run()
  const timer = setInterval(run, AUTO_CHECK_INTERVAL_MS)
  const stopSettings = useSettings.subscribe((state, previous) => {
    if (state.autoCheckUpdates && !previous.autoCheckUpdates) run()
  })
  return () => {
    clearInterval(timer)
    stopSettings()
  }
}
