import { t } from '@lingui/core/macro'
import { toast } from 'sonner'
import { useSettingsPage } from '@/features/settings/store'
import { ipc } from '@/lib/ipc'
import type { ConnectionService, ScmProviderStatus } from '@/lib/ipc'
import { SERVICES } from './constants'
import { useConnections } from './store'

const loadConnections = () =>
  ipc
    .connectionsList()
    .then((statuses) => useConnections.getState().setStatuses(statuses))
    .catch((error: unknown) => console.error('Could not read the connections', error))

export const watchConnections = () => {
  void loadConnections()
  const stop = ipc.onConnectionsChanged(() => void loadConnections())
  return () => void stop.then((unlisten) => unlisten())
}

export const openServices = () => useSettingsPage.getState().open('services')

// Resolves to what went wrong, or null. The caller drops the keys either way.
export const connect = async (service: ConnectionService, keys: Record<string, string>) => {
  try {
    await ipc.connectionConnect(service, keys)
    return null
  } catch (error) {
    return String(error)
  }
}

export const testConnection = async (service: ConnectionService) => {
  const { name } = SERVICES[service]
  try {
    await ipc.connectionTest(service)
    toast.success(t`${name} answers`)
  } catch (error) {
    toast.error(t`${name} did not answer as it should`, { description: String(error) })
  }
}

export const disconnect = async (service: ConnectionService) => {
  const { name, fields } = SERVICES[service]
  try {
    await ipc.connectionDisconnect(service)
    const description =
      fields.length > 1 ? t`Its tokens were deleted from this computer.` : t`Its key was deleted from this computer.`
    toast(t`${name} is disconnected`, { description })
  } catch (error) {
    toast.error(t`Could not disconnect ${name}`, { description: String(error) })
  }
}

export const githubSignIn = (status: ScmProviderStatus | undefined) => {
  if (!status) return t`Checking…`
  switch (status.state.type) {
    case 'signedIn': {
      const { account } = status.state
      return account ? t`Signed in as ${account}` : t`Signed in`
    }
    case 'signedOut':
      return t`The GitHub CLI is not signed in.`
    case 'missing':
      return t`The GitHub CLI is not installed.`
    case 'needsSetup':
      return status.state.detail
    case 'unknown': {
      const { detail } = status.state
      return t`Could not check the sign-in: ${detail}`
    }
  }
}
