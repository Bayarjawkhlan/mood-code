import { TriangleAlertIcon } from 'lucide-react'

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { useTranslate } from '@/lib/i18n'
import type { GitTool } from '@/lib/ipc'

import { GIT_MISSING_TEXT } from '../constants'
import { GitInstallActions } from './git-install-actions'

export const GitMissingAlert = ({ git }: { git: Extract<GitTool, { type: 'missing' }> }) => {
  const translate = useTranslate()
  const text = GIT_MISSING_TEXT[git.reason]
  return (
    <div className="p-2">
      <Alert className="bg-background/60">
        <TriangleAlertIcon className="text-git-modified" />
        <AlertTitle className="text-[13px]">{translate(text.title)}</AlertTitle>
        <AlertDescription className="flex flex-col gap-2 text-[12px] leading-5">
          <p>{translate(text.description)}</p>
          {git.detail ? (
            <p className="font-mono text-[11px] break-words text-muted-foreground select-text">{git.detail}</p>
          ) : null}
          <GitInstallActions git={git} size="xs" />
        </AlertDescription>
      </Alert>
    </div>
  )
}
