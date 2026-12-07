import { openUrl } from '@tauri-apps/plugin-opener'
import { format } from 'date-fns'
import { ExternalLinkIcon } from 'lucide-react'
import { useEffect, useState } from 'react'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'

import { MarkdownLink } from '@/components/markdown-link'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Progress } from '@/components/ui/progress'
import { Spinner } from '@/components/ui/spinner'
import { SettingsCard } from '@/features/settings/components/settings-card'
import type { SettingsRowDef } from '@/features/settings/types'
import { formatMegabytes } from '@/features/settings/utils'
import { useWorkspace } from '@/features/workspace/store'
import type { AppAbout, UpdateInfo } from '@/lib/ipc'

import { aboutLinks } from '../constants'
import { useUpdates } from '../store'
import type { UpdateStatus } from '../types'
import { checkForUpdates, downloadUpdate, installUpdate, loadAbout, retryUpdate } from '../utils'

const REMARK_PLUGINS = [remarkGfm]

const MARKDOWN_COMPONENTS = { a: MarkdownLink }

const buildLabel = () => {
  if (__BUILD_COMMIT__ === 'dev') return 'Development build'
  const date = new Date(__BUILD_DATE__)
  return Number.isNaN(date.getTime()) ? __BUILD_COMMIT__ : `${__BUILD_COMMIT__} · ${format(date, 'PP')}`
}

const openLink = (url: string) => {
  openUrl(url).catch((error: unknown) => console.error('Could not open the browser', error))
}

const ReleaseNotes = ({ update }: { update: UpdateInfo }) =>
  update.notes ? (
    <div className="markdown max-h-64 overflow-y-auto rounded-md border bg-background px-3 py-2 text-xs leading-relaxed break-words select-text">
      <Markdown remarkPlugins={REMARK_PLUGINS} components={MARKDOWN_COMPONENTS}>
        {update.notes}
      </Markdown>
    </div>
  ) : null

const UpdateRow = ({ about }: { about: AppAbout }) => {
  const status = useUpdates((state) => state.status)
  const runningCount = useWorkspace(
    (state) => state.threads.filter((thread) => thread.turnStartedAt !== null).length
  )

  const [isConfirming, setIsConfirming] = useState(false)

  const handleRestart = (update: UpdateInfo) => {
    if (runningCount > 0) setIsConfirming(true)
    else void installUpdate(update)
  }

  if (about.updates !== 'ready') {
    return (
      <div className="px-4 py-3 text-[13px] text-muted-foreground">
        {about.updates === 'development'
          ? 'Updates are off for development builds.'
          : 'Updates aren’t set up for this build.'}
      </div>
    )
  }

  const update = 'update' in status ? status.update : null
  return (
    <div className="flex flex-col gap-3 px-4 py-3">
      <div className="flex min-h-8 items-center gap-6">
        <div aria-live="polite" className="flex min-w-0 flex-1 flex-col gap-0.5">
          <StatusText status={status} />
        </div>
        <StatusAction status={status} onRestart={handleRestart} />
      </div>
      {status.kind === 'downloading' ? (
        <Progress
          value={status.total ? (status.downloaded / status.total) * 100 : 0}
          aria-label={`Downloading Mood Code ${status.update.version}`}
        />
      ) : null}
      {update && status.kind !== 'error' ? <ReleaseNotes update={update} /> : null}
      {update ? (
        <AlertDialog open={isConfirming} onOpenChange={setIsConfirming}>
          <AlertDialogContent size="sm">
            <AlertDialogHeader>
              <AlertDialogTitle>Restart to update?</AlertDialogTitle>
              <AlertDialogDescription>
                {`${runningCount} ${runningCount === 1 ? 'thread is' : 'threads are'} still working and will be stopped.`}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              <AlertDialogAction autoFocus onClick={() => void installUpdate(update)}>
                Restart now
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      ) : null}
    </div>
  )
}

const StatusText = ({ status }: { status: UpdateStatus }) => {
  switch (status.kind) {
    case 'idle':
      return <span className="text-[13px] text-foreground">Check for a newer version of Mood Code.</span>
    case 'checking':
      return (
        <span className="flex items-center gap-2 text-[13px] text-foreground">
          <Spinner className="size-3.5" />
          Checking for updates…
        </span>
      )
    case 'upToDate':
      return (
        <>
          <span className="text-[13px] text-foreground">Mood Code is up to date.</span>
          <span className="text-xs text-muted-foreground">Checked at {format(status.checkedAt, 'p')}</span>
        </>
      )
    case 'available':
      return (
        <>
          <span className="text-[13px] text-foreground">Mood Code {status.update.version} is available.</span>
          <span className="text-xs text-muted-foreground">You have {status.update.currentVersion}.</span>
        </>
      )
    case 'downloading':
      return (
        <>
          <span className="text-[13px] text-foreground">Downloading Mood Code {status.update.version}…</span>
          <span className="text-xs text-muted-foreground tabular-nums">
            {status.total
              ? `${formatMegabytes(status.downloaded)} of ${formatMegabytes(status.total)}`
              : formatMegabytes(status.downloaded)}
          </span>
        </>
      )
    case 'ready':
      return (
        <>
          <span className="text-[13px] text-foreground">Mood Code {status.update.version} is ready.</span>
          <span className="text-xs text-muted-foreground">Restart Mood Code to finish updating.</span>
        </>
      )
    case 'installing':
      return (
        <span className="flex items-center gap-2 text-[13px] text-foreground">
          <Spinner className="size-3.5" />
          Installing Mood Code {status.update.version}…
        </span>
      )
    case 'error':
      return (
        <>
          <span className="text-[13px] text-foreground">
            {status.step === 'check' ? 'Could not check for updates.' : 'Could not update Mood Code.'}
          </span>
          <span className="text-xs break-words text-destructive">{status.message}</span>
        </>
      )
  }
}

type StatusActionProps = { status: UpdateStatus; onRestart: (update: UpdateInfo) => void }

const StatusAction = ({ status, onRestart }: StatusActionProps) => {
  switch (status.kind) {
    case 'idle':
    case 'upToDate':
    case 'checking':
      return (
        <Button
          variant="outline"
          size="sm"
          disabled={status.kind === 'checking'}
          onClick={() => void checkForUpdates({ automatic: false })}
        >
          Check for updates
        </Button>
      )
    case 'available':
      return (
        <Button size="sm" onClick={() => void downloadUpdate(status.update)}>
          Download and install
        </Button>
      )
    case 'downloading':
    case 'installing':
      return null
    case 'ready':
      return (
        <Button size="sm" onClick={() => onRestart(status.update)}>
          Restart now
        </Button>
      )
    case 'error':
      return (
        <Button variant="outline" size="sm" onClick={() => void retryUpdate(status)}>
          Try again
        </Button>
      )
  }
}

const DetailRow = ({ label, value }: { label: string; value: string }) => (
  <div className="flex min-h-10 items-center gap-6 px-4 py-2">
    <span className="flex-1 text-[13px] text-muted-foreground">{label}</span>
    <span className="font-mono text-xs text-foreground select-text">{value}</span>
  </div>
)

export const AboutSection = ({ rows }: { rows: readonly SettingsRowDef[] }) => {
  const about = useUpdates((state) => state.about)

  const [loadError, setLoadError] = useState<string | null>(null)

  useEffect(() => {
    loadAbout().catch((error: unknown) => setLoadError(String(error)))
  }, [])

  if (!about) {
    return loadError ? <p className="px-4 text-[13px] text-destructive">{loadError}</p> : null
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-center gap-4 rounded-lg border bg-card p-4">
        <img src="/favicon.svg" alt="" className="size-14 shrink-0" />
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="text-base font-medium text-foreground">Mood Code</span>
          <span className="text-xs text-muted-foreground">Version {about.version}</span>
        </div>
      </div>

      <section aria-label="Updates" className="flex flex-col gap-2">
        <h3 className="px-4 text-[13px] font-medium text-muted-foreground">Updates</h3>
        <div className="divide-y rounded-lg border bg-card">
          <UpdateRow about={about} />
        </div>
        <SettingsCard rows={rows} />
      </section>

      <section aria-label="Build" className="flex flex-col gap-2">
        <h3 className="px-4 text-[13px] font-medium text-muted-foreground">Build</h3>
        <div className="divide-y rounded-lg border bg-card">
          <DetailRow label="Version" value={about.version} />
          <DetailRow label="Build" value={buildLabel()} />
          <DetailRow label="Tauri" value={about.tauriVersion} />
          <DetailRow label="Webview" value={about.webviewVersion ?? 'Unknown'} />
        </div>
      </section>

      <div className="flex flex-wrap gap-2 px-1">
        {aboutLinks(about.version).map((link) => (
          <Button key={link.label} variant="outline" size="sm" onClick={() => openLink(link.url)}>
            {link.label}
            <ExternalLinkIcon data-icon="inline-end" />
          </Button>
        ))}
      </div>
    </div>
  )
}
