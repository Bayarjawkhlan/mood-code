import { Trans, useLingui } from '@lingui/react/macro'
import { DownloadIcon, ExternalLinkIcon, RotateCwIcon, SquareTerminalIcon } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import type { GitTool } from '@/lib/ipc'
import { translate } from '@/lib/i18n'
import { cn } from '@/lib/utils'

import { GIT_INSTALL, GIT_MISSING_TEXT } from '../constants'
import { useSourceControl } from '../store'
import { checkGitAgain, installGit, openGitDownload, showInstallTerminal } from '../utils'

type GitInstallActionsProps = { git: Extract<GitTool, { type: 'missing' }>; size?: 'xs' | 'sm'; className?: string }

export const GitInstallActions = ({ git, size = 'sm', className }: GitInstallActionsProps) => {
  const { t } = useLingui()
  const isInstalling = useSourceControl((state) => state.installing.git !== undefined)

  const [isChecking, setIsChecking] = useState(false)

  const handleCheck = async () => {
    setIsChecking(true)
    const next = await checkGitAgain()
    setIsChecking(false)
    if (next.type === 'ready') {
      const { version } = next
      toast.success(t`Git ${version} is ready`)
    } else toast.error(translate(GIT_MISSING_TEXT[next.reason].title), { description: next.detail ?? undefined })
  }

  const canInstall = git.reason !== 'broken'
  const offersTools = canInstall && git.reason === 'commandLineTools'
  const offersHomebrew = canInstall && git.homebrew
  return (
    <div className={cn('flex flex-wrap items-center gap-1.5', className)}>
      {isInstalling ? (
        <>
          <span className="flex items-center gap-1.5 text-xs text-muted-foreground" aria-live="polite">
            <Spinner className="size-3.5" />
            <Trans>Installing…</Trans>
          </span>
          <Button variant="ghost" size={size} onClick={() => showInstallTerminal('git')}>
            <SquareTerminalIcon data-icon="inline-start" />
            <Trans>Show terminal</Trans>
          </Button>
        </>
      ) : (
        <>
          {offersTools ? (
            <Button size={size} onClick={() => installGit(GIT_INSTALL.commandLineTools)}>
              <DownloadIcon data-icon="inline-start" />
              <Trans>Install</Trans>
            </Button>
          ) : null}
          {offersHomebrew ? (
            <Button
              size={size}
              variant={offersTools ? 'outline' : 'default'}
              onClick={() => installGit(GIT_INSTALL.homebrew)}
            >
              {offersTools ? null : <DownloadIcon data-icon="inline-start" />}
              {offersTools ? <Trans>Install with Homebrew</Trans> : <Trans>Install</Trans>}
            </Button>
          ) : null}
          {canInstall && !offersTools && !offersHomebrew ? (
            <Button size={size} onClick={() => void openGitDownload(GIT_INSTALL.download)}>
              <ExternalLinkIcon data-icon="inline-start" />
              <Trans>Get Git</Trans>
            </Button>
          ) : null}
        </>
      )}
      <Button variant="ghost" size={size} disabled={isChecking} onClick={() => void handleCheck()}>
        {isChecking ? <Spinner data-icon="inline-start" /> : <RotateCwIcon data-icon="inline-start" />}
        <Trans>Check again</Trans>
      </Button>
    </div>
  )
}
