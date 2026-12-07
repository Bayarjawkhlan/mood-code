import { Plural, Trans, useLingui } from '@lingui/react/macro'
import { openUrl } from '@tauri-apps/plugin-opener'
import { format } from 'date-fns'
import { de } from 'date-fns/locale'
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
import { formatClock, useDateFormat } from '@/lib/dates'
import { i18n, useTranslate } from '@/lib/i18n'
import type { AppAbout, UpdateInfo } from '@/lib/ipc'

import { aboutLinks } from '../constants'
import { useUpdates } from '../store'
import type { UpdateStatus } from '../types'
import { checkForUpdates, downloadUpdate, installUpdate, loadAbout, retryUpdate } from '../utils'

const REMARK_PLUGINS = [remarkGfm]

const MARKDOWN_COMPONENTS = { a: MarkdownLink }

const buildLabel = (developmentBuild: string) => {
  if (__BUILD_COMMIT__ === 'dev') return developmentBuild
  const date = new Date(__BUILD_DATE__)
  if (Number.isNaN(date.getTime())) return __BUILD_COMMIT__
  return `${__BUILD_COMMIT__} · ${format(date, 'PP', { locale: i18n.locale === 'de' ? de : undefined })}`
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
  const { t } = useLingui()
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
          ? t`Updates are off for development builds.`
          : t`Updates aren’t set up for this build.`}
      </div>
    )
  }

  const update = 'update' in status ? status.update : null
  const version = status.kind === 'downloading' ? status.update.version : ''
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
          aria-label={t`Downloading Mood Code ${version}`}
        />
      ) : null}
      {update && status.kind !== 'error' ? <ReleaseNotes update={update} /> : null}
      {update ? (
        <AlertDialog open={isConfirming} onOpenChange={setIsConfirming}>
          <AlertDialogContent size="sm">
            <AlertDialogHeader>
              <AlertDialogTitle>
                <Trans>Restart to update?</Trans>
              </AlertDialogTitle>
              <AlertDialogDescription>
                <Plural
                  value={runningCount}
                  one="# thread is still working and will be stopped."
                  other="# threads are still working and will be stopped."
                />
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>
                <Trans>Cancel</Trans>
              </AlertDialogCancel>
              <AlertDialogAction autoFocus onClick={() => void installUpdate(update)}>
                <Trans>Restart now</Trans>
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      ) : null}
    </div>
  )
}

const StatusText = ({ status }: { status: UpdateStatus }) => {
  const { t } = useLingui()
  useDateFormat()
  const version = 'update' in status ? (status.update?.version ?? '') : ''
  const currentVersion = status.kind === 'available' ? status.update.currentVersion : ''
  const checkedAt = status.kind === 'upToDate' ? formatClock(status.checkedAt) : ''
  const downloaded = status.kind === 'downloading' ? formatMegabytes(status.downloaded) : ''
  const total = status.kind === 'downloading' && status.total ? formatMegabytes(status.total) : ''
  switch (status.kind) {
    case 'idle':
      return (
        <span className="text-[13px] text-foreground">
          <Trans>Check for a newer version of Mood Code.</Trans>
        </span>
      )
    case 'checking':
      return (
        <span className="flex items-center gap-2 text-[13px] text-foreground">
          <Spinner className="size-3.5" />
          <Trans>Checking for updates…</Trans>
        </span>
      )
    case 'upToDate':
      return (
        <>
          <span className="text-[13px] text-foreground">
            <Trans>Mood Code is up to date.</Trans>
          </span>
          <span className="text-xs text-muted-foreground">
            <Trans>Checked at {checkedAt}</Trans>
          </span>
        </>
      )
    case 'available':
      return (
        <>
          <span className="text-[13px] text-foreground">
            <Trans>Mood Code {version} is available.</Trans>
          </span>
          <span className="text-xs text-muted-foreground">
            <Trans>You have {currentVersion}.</Trans>
          </span>
        </>
      )
    case 'downloading':
      return (
        <>
          <span className="text-[13px] text-foreground">
            <Trans>Downloading Mood Code {version}…</Trans>
          </span>
          <span className="text-xs text-muted-foreground tabular-nums">
            {status.total ? t`${downloaded} of ${total}` : downloaded}
          </span>
        </>
      )
    case 'ready':
      return (
        <>
          <span className="text-[13px] text-foreground">
            <Trans>Mood Code {version} is ready.</Trans>
          </span>
          <span className="text-xs text-muted-foreground">
            <Trans>Restart Mood Code to finish updating.</Trans>
          </span>
        </>
      )
    case 'installing':
      return (
        <span className="flex items-center gap-2 text-[13px] text-foreground">
          <Spinner className="size-3.5" />
          <Trans>Installing Mood Code {version}…</Trans>
        </span>
      )
    case 'error':
      return (
        <>
          <span className="text-[13px] text-foreground">
            {status.step === 'check' ? t`Could not check for updates.` : t`Could not update Mood Code.`}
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
          <Trans>Check for updates</Trans>
        </Button>
      )
    case 'available':
      return (
        <Button size="sm" onClick={() => void downloadUpdate(status.update)}>
          <Trans>Download and install</Trans>
        </Button>
      )
    case 'downloading':
    case 'installing':
      return null
    case 'ready':
      return (
        <Button size="sm" onClick={() => onRestart(status.update)}>
          <Trans>Restart now</Trans>
        </Button>
      )
    case 'error':
      return (
        <Button variant="outline" size="sm" onClick={() => void retryUpdate(status)}>
          <Trans>Try again</Trans>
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
  const { t } = useLingui()
  const translate = useTranslate()
  const about = useUpdates((state) => state.about)

  const [loadError, setLoadError] = useState<string | null>(null)

  useEffect(() => {
    loadAbout().catch((error: unknown) => setLoadError(String(error)))
  }, [])

  if (!about) {
    return loadError ? <p className="px-4 text-[13px] text-destructive">{loadError}</p> : null
  }

  const { version } = about
  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-center gap-4 rounded-lg border bg-card p-4">
        <img src="/favicon.svg" alt="" className="size-14 shrink-0" />
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="text-base font-medium text-foreground">Mood Code</span>
          <span className="text-xs text-muted-foreground">{t`Version ${version}`}</span>
        </div>
      </div>

      <section aria-label={t`Updates`} className="flex flex-col gap-2">
        <h3 className="px-4 text-[13px] font-medium text-muted-foreground">
          <Trans>Updates</Trans>
        </h3>
        <div className="divide-y rounded-lg border bg-card">
          <UpdateRow about={about} />
        </div>
        <SettingsCard rows={rows} />
      </section>

      <section aria-label={t`Build`} className="flex flex-col gap-2">
        <h3 className="px-4 text-[13px] font-medium text-muted-foreground">
          <Trans>Build</Trans>
        </h3>
        <div className="divide-y rounded-lg border bg-card">
          <DetailRow label={t`Version`} value={about.version} />
          <DetailRow label={t`Build`} value={buildLabel(t`Development build`)} />
          <DetailRow label="Tauri" value={about.tauriVersion} />
          <DetailRow label="Webview" value={about.webviewVersion ?? t`Unknown`} />
        </div>
      </section>

      <div className="flex flex-wrap gap-2 px-1">
        {aboutLinks(about.version).map((link) => (
          <Button key={link.url} variant="outline" size="sm" onClick={() => openLink(link.url)}>
            {translate(link.label)}
            <ExternalLinkIcon data-icon="inline-end" />
          </Button>
        ))}
      </div>
    </div>
  )
}
