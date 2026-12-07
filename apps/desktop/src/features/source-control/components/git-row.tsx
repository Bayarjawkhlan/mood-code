import { Trans, useLingui } from '@lingui/react/macro'

import { Badge } from '@/components/ui/badge'
import { useTranslate } from '@/lib/i18n'

import { GIT_MISSING_TEXT } from '../constants'
import { useSourceControl } from '../store'
import { GitInstallActions } from './git-install-actions'
import { ScmMark } from './scm-mark'

export const GitRow = () => {
  const { t } = useLingui()
  const translate = useTranslate()
  const git = useSourceControl((state) => state.git)
  const path = git?.type === 'ready' ? git.path : ''
  const missing = git?.type === 'missing' ? GIT_MISSING_TEXT[git.reason] : null
  const title = missing ? translate(missing.title) : ''
  const detail = git?.type === 'missing' ? (git.detail ?? translate(GIT_MISSING_TEXT[git.reason].description)) : ''

  return (
    <div className="flex flex-col gap-2 px-4 py-3">
      <div className="flex min-w-0 flex-col gap-0.5">
        <div className="flex min-w-0 flex-wrap items-center gap-2 text-[13px] leading-5">
          <ScmMark icon="git" tone={git === null ? 'off' : git.type === 'ready' ? 'ready' : 'attention'} />
          <span className="font-medium text-foreground">Git</span>
          {git?.type === 'ready' ? (
            <code className="font-mono text-xs text-muted-foreground tabular-nums">git version {git.version}</code>
          ) : null}
          {git?.type === 'missing' ? (
            <Badge variant="outline" className="text-[11px] text-muted-foreground">
              <Trans>Missing</Trans>
            </Badge>
          ) : null}
        </div>
        <div className="text-xs leading-5 text-pretty text-muted-foreground">
          {git === null ? t`Checking…` : git.type === 'ready' ? t`Available · ${path}` : t`${title}. ${detail}`}
        </div>
      </div>
      {git?.type === 'missing' ? <GitInstallActions git={git} /> : null}
    </div>
  )
}
