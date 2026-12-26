import { AppState } from 'react-native'

import { CLOSE_CODES, type Command, type HsError, PROTOCOL_VERSION, type ResultFor } from '@mood-code/protocol'
import {
  ConnectionClosedError,
  HandshakeError,
  type ProtocolClient,
  RequestError,
  type WebSocketLike,
  connect,
  fromBase64Url
} from '@mood-code/protocol/client'
import Constants from 'expo-constants'
import * as Device from 'expo-device'

import { keepNotesSaved, openNotes } from '@/connection/notes'
import { UnreachableError, guardSocket, openFirst } from '@/connection/socket'
import {
  type AppSettings,
  type DesktopRecord,
  ensureDeviceKey,
  loadDesktops,
  loadDeviceKey,
  loadSettings,
  removeDesktop,
  removeDeviceKey,
  saveDesktop,
  saveSettings
} from '@/connection/storage'
import { attachClient, detachClient } from '@/connection/sync'
import { keyFingerprint } from '@/lib/fingerprint'
import { dropHeldActs } from '@/lib/held-act'
import { type PairLink, isTailscaleHost, socketUrl } from '@/lib/pair-link'
import { randomBytes, randomFraction } from '@/lib/random'
import { useAlerts } from '@/stores/alerts'
import { resetBots } from '@/stores/bots'
import { resetChanges } from '@/stores/changes'
import { resetComposer } from '@/stores/composer'
import {
  type ConnectionStatus,
  type OfflineProblem,
  type PairingPhase,
  activeDesktop,
  useConnection
} from '@/stores/connection'
import { resetDrafts } from '@/stores/drafts'
import { resetGit } from '@/stores/git'
import { resetInbox } from '@/stores/inbox'
import { resetIssues } from '@/stores/issues'
import { resetJobs } from '@/stores/jobs'
import { resetProjectPictures } from '@/stores/project-pictures'
import { resetPullRequests } from '@/stores/pull-requests'
import { resetSchedules } from '@/stores/schedules'
import { resetSimulators } from '@/stores/simulators'
import { resetThreads } from '@/stores/threads'
import { resetTranscripts } from '@/stores/transcripts'
import { resetWorktrees } from '@/stores/worktrees'

export const APP_VERSION = Constants.expoConfig?.version ?? '0.1.0'
const PLATFORM = process.env.EXPO_OS ?? 'ios'
const MIN_BACKOFF_MS = 1000
const MAX_BACKOFF_MS = 30_000
const PAIR_APPROVAL_TIMEOUT_MS = 75_000
const FORGET_TIMEOUT_MS = 3000

let client: ProtocolClient | null = null
let generation = 0
let attempt = 0
let retryTimer: ReturnType<typeof setTimeout> | null = null
let connecting = false
let toldAway = false

function setStatus(status: ConnectionStatus) {
  useConnection.setState({ status })
}

function updateDesktop(id: string, patch: Partial<DesktopRecord>) {
  const desktops = useConnection
    .getState()
    .desktops.map((desktop) => (desktop.id === id ? { ...desktop, ...patch } : desktop))
  useConnection.setState({ desktops })
  const record = desktops.find((desktop) => desktop.id === id)
  if (record) void saveDesktop(record)
}

export function rememberPushToken(desktopId: string, pushToken: string | null) {
  updateDesktop(desktopId, { pushToken })
}

export function setSettings(patch: Partial<AppSettings>) {
  const settings = { ...useConnection.getState().settings, ...patch }
  useConnection.setState({ settings })
  void saveSettings(settings)
}

class OfflineError extends Error {
  constructor() {
    super('Not connected to the desktop')
    this.name = 'OfflineError'
  }
}

export function request<C extends Command>(command: C, timeoutMs?: number): Promise<ResultFor<C['type']>> {
  if (!client) return Promise.reject(new OfflineError())
  return client.request(command, timeoutMs === undefined ? undefined : { timeoutMs })
}

// The answer got lost, not the command: the desktop may have done it.
export function isUnanswered(error: unknown) {
  return error instanceof ConnectionClosedError || (error instanceof RequestError && error.code === 'timeout')
}

export function errorMessage(error: unknown): string {
  if (error instanceof OfflineError) return 'Not connected to the desktop.'
  if (error instanceof RequestError) {
    switch (error.code) {
      case 'desktopNotReady':
        return 'Mood Code on the desktop is still starting. Try again in a moment.'
      case 'timeout':
        return 'The desktop did not answer in time.'
      case 'rateLimited':
        return 'Too many requests. Wait a moment and try again.'
      case 'forbiddenPath':
        return 'That path is outside the project.'
      case 'tooLarge':
        return 'That is too large to send to the phone.'
      default:
        return error.message
    }
  }
  if (error instanceof ConnectionClosedError) return 'The connection closed.'
  return error instanceof Error ? error.message : String(error)
}

// Close codes and hsError frames travel in plaintext over ws:// and can be forged by anyone on the network: they are
// shown to the user but never delete a desktop or lower the protocol version.
function describeRefusal(refusal: HsError | null, machineName: string): { problem: OfflineProblem; message: string } {
  if (refusal?.code === 'unsupportedVersion')
    return { problem: 'version', message: versionMessage(refusal, machineName) }
  if (refusal?.code === 'notFound')
    return {
      problem: 'unpaired',
      message: `${machineName} may have unpaired this phone. Pair again from its Settings → Devices, or remove it here.`
    }
  return { problem: 'closed', message: refusal?.message ?? `${machineName} refused the connection.` }
}

function versionMessage(refusal: Pick<HsError, 'min' | 'max'> | null, machineName: string) {
  if (refusal?.max !== undefined && refusal.max < PROTOCOL_VERSION)
    return `${machineName} runs an older Mood Code. Update the desktop app to connect.`
  if (refusal?.min !== undefined && refusal.min > PROTOCOL_VERSION)
    return `${machineName} needs a newer version of this app. Update Mood Code on your phone.`
  return `${machineName} and this phone speak different protocol versions. Update both apps.`
}

function describeClose(
  code: number,
  reason: string,
  machineName: string
): { problem: OfflineProblem; message: string } {
  switch (code) {
    case CLOSE_CODES.revoked:
      return {
        problem: 'unpaired',
        message: `${machineName} may have unpaired this phone. Pair again from its Settings → Devices, or remove it here.`
      }
    case CLOSE_CODES.unsupportedVersion:
      return { problem: 'version', message: versionMessage(null, machineName) }
    case CLOSE_CODES.badFrame:
      return { problem: 'fault', message: `The connection to ${machineName} broke (${reason || 'bad frame'}).` }
    case CLOSE_CODES.tooSlow:
      return { problem: 'closed', message: `${machineName} closed the connection because the phone fell behind.` }
    default:
      return { problem: 'closed', message: `Lost the connection to ${machineName}.` }
  }
}

function orderedHosts(desktop: DesktopRecord) {
  const hosts = desktop.hosts.filter((host) => host !== desktop.lastGoodHost)
  return desktop.lastGoodHost ? [desktop.lastGoodHost, ...hosts] : hosts
}

function routeFor(host: string) {
  return isTailscaleHost(host) ? ('tailscale' as const) : ('lan' as const)
}

function resetDesktopData() {
  dropHeldActs()
  // Its Undo belongs to the computer before.
  useAlerts.setState({ alert: null })
  resetThreads()
  resetTranscripts()
  resetPullRequests()
  resetInbox()
  resetBots()
  resetSchedules()
  resetProjectPictures()
  resetWorktrees()
  resetJobs()
  resetIssues()
  resetGit()
  resetSimulators()
  resetChanges()
  resetComposer()
  resetDrafts()
}

function clearRetry() {
  if (retryTimer) clearTimeout(retryTimer)
  retryTimer = null
}

function scheduleRetry(problem: OfflineProblem, message: string) {
  clearRetry()
  const slow = problem === 'unpaired' || problem === 'version'
  const base = slow ? MAX_BACKOFF_MS : Math.min(MAX_BACKOFF_MS, MIN_BACKOFF_MS * 2 ** attempt)
  const delay = Math.round(base * (0.8 + randomFraction() * 0.4))
  attempt++
  setStatus({ kind: 'offline', problem, message, retryAt: Date.now() + delay })
  const scheduled = generation
  retryTimer = setTimeout(() => {
    if (scheduled === generation) void connectActive()
  }, delay)
}

function dropClient(code = 1000, reason = '') {
  const previous = client
  client = null
  toldAway = false
  detachClient()
  try {
    previous?.close(code, reason)
  } catch {
    // Already closed.
  }
}

function adopt(desktop: DesktopRecord, next: ProtocolClient, host: string, hello: ResultFor<'hello'>) {
  client = next
  attempt = 0
  const ownGeneration = generation
  useConnection.setState({ hello })
  setStatus({ kind: 'connected', host, route: routeFor(host) })
  updateDesktop(desktop.id, {
    lastGoodHost: host,
    lastSeenAt: Date.now(),
    machineName: hello.machineName || desktop.machineName,
    appVersion: hello.appVersion,
    capabilities: hello.capabilities
  })
  next.onClose((code, reason) => {
    if (ownGeneration !== generation || client !== next) return
    client = null
    detachClient()
    updateDesktop(desktop.id, { lastSeenAt: Date.now() })
    const { problem, message } = describeClose(code, reason, desktop.machineName)
    scheduleRetry(problem, message)
  })
  attachClient(next, { fault: faultActive, revoked: (reason) => handleDeviceRevoked(desktop.id, reason) })
  toldAway = false
  if (AppState.currentState === 'background') tellActive(false)
}

// iOS keeps a socket answering for some seconds in the background, and the desktop would take the phone for present.
function tellActive(active: boolean) {
  if (toldAway === !active) return
  toldAway = !active
  // A desktop from before this command answers `unknownCommand`.
  request({ type: 'setAppActive', active }).catch(() => undefined)
}

function faultActive() {
  const desktop = activeDesktop()
  dropClient(CLOSE_CODES.badFrame, 'unreadable message')
  scheduleRetry(
    'fault',
    `${desktop?.machineName ?? 'The desktop'} sent a message this app could not read. Reconnecting…`
  )
}

async function handshake(desktop: DesktopRecord, socket: WebSocketLike, onFault: () => void) {
  const deviceKey = await loadDeviceKey()
  if (!deviceKey) throw new Error('This phone has no pairing key. Pair it again.')
  return connect(guardSocket(socket, onFault), {
    desktopPublicKey: fromBase64Url(desktop.publicKey),
    deviceKey,
    mode: { kind: 'connect', deviceId: desktop.deviceId },
    randomBytes,
    appVersion: APP_VERSION,
    platform: PLATFORM
  })
}

async function connectActive() {
  const desktop = activeDesktop()
  clearRetry()
  if (!desktop) {
    setStatus({ kind: 'idle' })
    return
  }
  if (connecting || client) return
  connecting = true
  const ownGeneration = generation
  setStatus({ kind: 'connecting', attempt })
  let faulted = false
  try {
    const { socket, host } = await openFirst(orderedHosts(desktop), (address) => socketUrl(address, desktop.port))
    const { client: next, hello } = await handshake(desktop, socket, () => {
      faulted = true
      try {
        socket.close(CLOSE_CODES.badFrame, 'unreadable message')
      } catch {
        // Already closed.
      }
      if (client) faultActive()
    })
    if (ownGeneration !== generation || faulted) {
      next.close()
      return
    }
    adopt(desktop, next, host, hello)
  } catch (error) {
    if (ownGeneration !== generation) return
    if (error instanceof UnreachableError) {
      scheduleRetry(
        'unreachable',
        `Can't reach ${desktop.machineName}. Check that the phone is on the same Wi-Fi, or that Tailscale is on.`
      )
    } else if (error instanceof HandshakeError) {
      const { problem, message } =
        error.failure === 'refused'
          ? describeRefusal(error.refusal, desktop.machineName)
          : { problem: 'fault' as const, message: `The secure handshake with ${desktop.machineName} failed.` }
      scheduleRetry(problem, message)
    } else if (error instanceof ConnectionClosedError) {
      const { problem, message } = describeClose(error.code, error.reason, desktop.machineName)
      scheduleRetry(problem, message)
    } else {
      scheduleRetry('fault', errorMessage(error))
    }
  } finally {
    connecting = false
  }
}

export function reconnectNow() {
  attempt = 0
  if (client) return
  generation++
  connecting = false
  void connectActive()
}

export async function initSession() {
  const [desktops, settings] = await Promise.all([loadDesktops(), loadSettings()])
  const activeDesktopId = desktops.some((desktop) => desktop.id === settings.activeDesktopId)
    ? settings.activeDesktopId
    : (desktops[0]?.id ?? null)
  useConnection.setState({ desktops, settings: { ...settings, activeDesktopId }, ready: true })
  keepNotesSaved()
  void openNotes(activeDesktopId)
  void connectActive()
  AppState.addEventListener('change', (state) => {
    if (client && state === 'background') tellActive(false)
    if (client && state === 'active') tellActive(true)
    if (state === 'active' && !client && useConnection.getState().status.kind === 'offline') reconnectNow()
  })
}

export function setAppearance(appearance: AppSettings['appearance']) {
  setSettings({ appearance })
}

export function rememberLastThread(threadId: string) {
  if (useConnection.getState().settings.lastThreadId !== threadId) setSettings({ lastThreadId: threadId })
}

export function setLanguage(language: AppSettings['language']) {
  setSettings({ language })
}

export function setEnvironmentFilter(environmentFilter: AppSettings['environmentFilter']) {
  setSettings({ environmentFilter })
}

export function switchDesktop(id: string) {
  if (useConnection.getState().settings.activeDesktopId === id && client) return
  generation++
  connecting = false
  dropClient(1000, 'switching desktop')
  resetDesktopData()
  useConnection.setState({ hello: null })
  setSettings({ activeDesktopId: id })
  void openNotes(id)
  attempt = 0
  void connectActive()
}

// It still sends to a phone that forgot it, so the last thing it hears is to stop.
function dropPush() {
  return request({ type: 'unregisterPush' }, FORGET_TIMEOUT_MS).catch(() => undefined)
}

export async function forgetDesktop(id: string, { revoked = false }: { revoked?: boolean } = {}) {
  const state = useConnection.getState()
  const wasActive = state.settings.activeDesktopId === id
  const forgotten = state.desktops.find((desktop) => desktop.id === id)
  if (wasActive && client && !revoked && forgotten?.pushToken) await dropPush()
  const desktops = useConnection.getState().desktops.filter((desktop) => desktop.id !== id)
  useConnection.setState({ desktops })
  await removeDesktop(id)
  // With no desktop left, the next pairing starts from a fresh key instead of one a revoked pairing knew.
  if (desktops.length === 0) await removeDeviceKey()
  if (!wasActive) return
  generation++
  connecting = false
  clearRetry()
  dropClient(1000, 'forgotten')
  resetDesktopData()
  useConnection.setState({ hello: null })
  setSettings({ activeDesktopId: desktops[0]?.id ?? null })
  void openNotes(desktops[0]?.id ?? null)
  attempt = 0
  void connectActive()
}

// The only automatic forget: an encrypted deviceRevoked event. Close codes and hsError never get here.
function handleDeviceRevoked(id: string, reason: string | null) {
  const desktop = useConnection.getState().desktops.find((candidate) => candidate.id === id)
  void forgetDesktop(id, { revoked: true }).then(() =>
    useConnection.setState({
      notice: `${desktop?.machineName ?? 'The desktop'} unpaired this phone.${reason ? ` ${reason}` : ''}`
    })
  )
}

function deviceName() {
  return (Device.deviceName ?? Device.modelName ?? (PLATFORM === 'ios' ? 'iPhone' : 'Android phone')).slice(0, 60)
}

function setPairingPhase(phase: PairingPhase) {
  const pairing = useConnection.getState().pairing
  if (pairing) useConnection.setState({ pairing: { ...pairing, phase } })
}

function pairFailure(error: unknown, link: PairLink): PairingPhase {
  const name = link.machineName
  if (error instanceof UnreachableError)
    return {
      kind: 'failed',
      title: `Can't reach ${name}`,
      message: 'Make sure this phone is on the same Wi-Fi as the computer, or that Tailscale is on for both.',
      retry: 'again'
    }
  if (error instanceof HandshakeError) {
    if (error.failure === 'timeout')
      return {
        kind: 'failed',
        title: 'No answer',
        message: `Nobody allowed this phone on ${name} within a minute. Try again and choose Allow on the desktop.`,
        retry: 'again'
      }
    if (error.failure === 'refused') {
      const refusal = error.refusal
      if (refusal?.code === 'unsupportedVersion')
        return { kind: 'failed', title: 'Update needed', message: versionMessage(refusal, name), retry: 'scan' }
      if (refusal?.code === 'notFound' || refusal?.code === 'staleCursor')
        return {
          kind: 'failed',
          title: 'This code has expired',
          message: `Show a new one on ${name}: Settings → Devices → Pair a phone, then scan it.`,
          retry: 'scan'
        }
      return {
        kind: 'failed',
        title: `${name} didn't allow this phone`,
        message: refusal?.message ?? 'The desktop refused the pairing.',
        retry: 'scan'
      }
    }
    return {
      kind: 'failed',
      title: 'Pairing failed',
      message: `The secure handshake with ${name} failed. Scan a new code.`,
      retry: 'scan'
    }
  }
  if (error instanceof ConnectionClosedError)
    return {
      kind: 'failed',
      title: `${name} didn't allow this phone`,
      message: 'The desktop closed the connection. If you chose Deny, scan the code again to retry.',
      retry: 'scan'
    }
  return { kind: 'failed', title: 'Pairing failed', message: errorMessage(error), retry: 'again' }
}

export async function startPairing(link: PairLink) {
  const deviceKey = await ensureDeviceKey()
  const fingerprint = await keyFingerprint(deviceKey.publicKey)
  useConnection.setState({ pairing: { machineName: link.machineName, fingerprint, phase: { kind: 'connecting' } } })
  if (Date.now() > link.expiresAt) {
    setPairingPhase({
      kind: 'failed',
      title: 'This code has expired',
      message: `Show a new one on ${link.machineName}: Settings → Devices → Pair a phone, then scan it.`,
      retry: 'scan'
    })
    return
  }
  let faulted = false
  try {
    const { socket, host } = await openFirst(link.hosts, (address) => socketUrl(address, link.port))
    setPairingPhase({ kind: 'waiting' })
    const { client: next, hello } = await connect(
      guardSocket(socket, () => {
        faulted = true
        socket.close(CLOSE_CODES.badFrame, 'unreadable message')
      }),
      {
        desktopPublicKey: fromBase64Url(link.desktopPublicKey),
        deviceKey,
        mode: {
          kind: 'pair',
          tokenId: link.tokenId,
          pairSecret: link.pairSecret,
          deviceName: deviceName(),
          platform: PLATFORM
        },
        randomBytes,
        handshakeTimeoutMs: PAIR_APPROVAL_TIMEOUT_MS,
        appVersion: APP_VERSION,
        platform: PLATFORM
      }
    )
    if (faulted) throw new Error('The desktop sent a message this app could not read.')
    const record: DesktopRecord = {
      id: link.desktopPublicKey,
      publicKey: link.desktopPublicKey,
      deviceId: next.deviceId,
      machineName: hello.machineName || link.machineName,
      hosts: link.hosts,
      port: link.port,
      lastGoodHost: host,
      pairedAt: Date.now(),
      lastSeenAt: Date.now(),
      appVersion: hello.appVersion,
      capabilities: hello.capabilities
    }
    await saveDesktop(record)
    generation++
    connecting = false
    clearRetry()
    dropClient(1000, 'switching desktop')
    resetDesktopData()
    const desktops = [...useConnection.getState().desktops.filter((desktop) => desktop.id !== record.id), record]
    useConnection.setState({ desktops })
    setSettings({ activeDesktopId: record.id })
    void openNotes(record.id)
    adopt(record, next, host, hello)
    setPairingPhase({ kind: 'paired' })
  } catch (error) {
    setPairingPhase(pairFailure(error, link))
  }
}

export function clearPairing() {
  useConnection.setState({ pairing: null })
}
