import { t } from '@lingui/core/macro'
import { openUrl } from '@tauri-apps/plugin-opener'
import { toast } from 'sonner'
import { useGit } from '@/features/git/store'
import { refreshAll } from '@/features/git/utils'
import { useSettings } from '@/features/settings/store'
import { useLayout } from '@/features/shell/store'
import { leaveFullPage } from '@/features/shell/utils'
import { openCommandOnce } from '@/features/terminal/command-once'
import { useTerminals } from '@/features/terminal/store'
import type { PaneActivity } from '@/features/terminal/types'
import { commandTabKey, openCommandTab } from '@/features/terminal/utils'
import { ipc } from '@/lib/ipc'
import type { ScmProvider, ScmProviderStatus } from '@/lib/ipc'
import { GIT_INSTALL_LIMIT_MS, PROVIDER_INFO, PROVIDER_INSTALL_LIMIT_MS, RECHECK_MS, SCM_PROVIDERS } from './constants'
import { useSourceControl } from './store'
import type { InstallTarget } from './types'

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

const isUsable = (status: ScmProviderStatus) => status.state.type !== 'missing' && status.state.type !== 'needsSetup'

export const loadProvider = async (provider: ScmProvider) => {
  try {
    const status = await ipc.scmProviderStatus(provider)
    useSourceControl.getState().setProvider(status)
    return status
  } catch (error) {
    console.error(`Could not check ${PROVIDER_INFO[provider].name}`, error)
    return null
  }
}

export const loadProviders = () => Promise.all(SCM_PROVIDERS.map(loadProvider))

const setEnabled = (provider: ScmProvider, enabled: boolean) => {
  const { scmProviders, update } = useSettings.getState()
  const rest = scmProviders.filter((item) => item !== provider)
  update({ scmProviders: enabled ? [...rest, provider] : rest })
}

type Watch = { timer: number; startedAt: number; sawRunning: boolean }

const watches = new Map<InstallTarget, Watch>()

const stopWatching = (target: InstallTarget) => {
  const watch = watches.get(target)
  if (watch) window.clearInterval(watch.timer)
  watches.delete(target)
  useSourceControl.getState().setInstalling(target, null)
}

// The command's end is known only in shells with Mood Code's integration, so the tool is also looked for on a timer.
const watchInstall = (target: InstallTarget, limitMs: number, check: (commandEnded: boolean) => Promise<void>) => {
  stopWatching(target)
  const startedAt = Date.now()
  const timer = window.setInterval(() => {
    if (Date.now() - startedAt > limitMs) {
      stopWatching(target)
      toast.error(t`Stopped waiting for the install`, { description: t`Check the terminal tab, then use Check again.` })
      return
    }
    void check(false)
  }, RECHECK_MS)
  watches.set(target, { timer, startedAt, sawRunning: false })
  return (activity: PaneActivity) => {
    const watch = watches.get(target)
    if (!watch) return
    if (activity === 'running') watch.sawRunning = true
    if (activity === 'exited' || (activity === 'idle' && watch.sawRunning)) void check(true)
  }
}

const runInTerminal = (title: string, command: string, onActivity?: (activity: PaneActivity) => void) => {
  const { tabId } = openCommandTab(title, null, commandTabKey(), `${command}\r`, onActivity)
  useLayout.getState().setTerminalOpen(true)
  return tabId
}

export const showInstallTerminal = (target: InstallTarget) => {
  const tabId = useSourceControl.getState().installing[target]
  const terminals = useTerminals.getState()
  if (tabId && terminals.tabs.some((tab) => tab.id === tabId)) terminals.setActiveTab(tabId)
  useLayout.getState().setTerminalOpen(true)
  leaveFullPage()
}

// Install, then switch on: the provider turns on only once its CLI is found.
export const installProvider = (provider: ScmProvider): string | null => {
  const { name } = PROVIDER_INFO[provider]
  const status = useSourceControl.getState().providers[provider]
  if (!status?.install) {
    void openUrl(PROVIDER_INFO[provider].download)
    toast(t`Install ${name}’s command-line tool, then switch it on`, {
      description: t`Homebrew was not found, so its download page opened.`
    })
    return null
  }
  const check = async (commandEnded: boolean) => {
    const next = await loadProvider(provider)
    if (!watches.has(provider)) return
    if (next && isUsable(next)) {
      stopWatching(provider)
      setEnabled(provider, true)
      const { version } = next
      toast.success(version ? t`${name} ${version} is installed` : t`${name} is installed`, {
        description: next.state.type === 'signedOut' ? t`Sign in to use it.` : undefined
      })
      return
    }
    if (commandEnded) {
      stopWatching(provider)
      toast.error(t`${name} was not installed`, { description: t`The terminal tab shows what went wrong.` })
    }
  }
  const onActivity = watchInstall(provider, PROVIDER_INSTALL_LIMIT_MS, check)
  const tabId = runInTerminal(t`Install ${name}`, status.install, onActivity)
  useSourceControl.getState().setInstalling(provider, tabId)
  return tabId
}

export const setProviderEnabled = (provider: ScmProvider, enabled: boolean) => {
  if (!enabled) {
    setEnabled(provider, false)
    return
  }
  const status = useSourceControl.getState().providers[provider]
  if (status && !isUsable(status)) {
    installProvider(provider)
    return
  }
  setEnabled(provider, true)
}

export const signInProvider = (provider: ScmProvider): string | null => {
  const status = useSourceControl.getState().providers[provider]
  if (!status) return null
  let sawRunning = false
  const { name } = PROVIDER_INFO[provider]
  const tabId = openCommandOnce(`${provider} ${status.signIn}`, (onActivity) =>
    runInTerminal(t`Sign in to ${name}`, status.signIn, (activity) => {
      onActivity(activity)
      if (activity === 'running') sawRunning = true
      if (activity === 'exited' || (activity === 'idle' && sawRunning)) void loadProvider(provider)
    })
  )
  useLayout.getState().setTerminalOpen(true)
  leaveFullPage()
  return tabId
}

export const checkGitAgain = async () => {
  const git = await useSourceControl.getState().loadGit({ force: true })
  if (git.type !== 'ready') return git
  stopWatching('git')
  const root = useGit.getState().root
  if (root) refreshAll(root)
  return git
}

export const installGit = (command: string) => {
  const check = async () => {
    const git = await checkGitAgain()
    if (git.type === 'ready') {
      const { version } = git
      toast.success(t`Git ${version} is ready`)
    }
  }
  // `xcode-select --install` returns as soon as Apple's installer opens, so the command's end proves nothing.
  watchInstall('git', GIT_INSTALL_LIMIT_MS, () => check())
  const tabId = runInTerminal(t`Install Git`, command)
  useSourceControl.getState().setInstalling('git', tabId)
}

export const openGitDownload = (url: string) =>
  openUrl(url).catch((error: unknown) => toast.error(t`Could not open the page`, { description: errorText(error) }))
