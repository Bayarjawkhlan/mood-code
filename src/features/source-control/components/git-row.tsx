import { Badge } from '@/components/ui/badge'

import { GIT_MISSING_TEXT } from '../constants'
import { useSourceControl } from '../store'
import { GitInstallActions } from './git-install-actions'
import { ScmMark } from './scm-mark'

export const GitRow = () => {
  const git = useSourceControl((state) => state.git)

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
              Missing
            </Badge>
          ) : null}
        </div>
        <div className="text-xs leading-5 text-pretty text-muted-foreground">
          {git === null
            ? 'Checking…'
            : git.type === 'ready'
              ? `Available · ${git.path}`
              : `${GIT_MISSING_TEXT[git.reason].title}. ${git.detail ?? GIT_MISSING_TEXT[git.reason].description}`}
        </div>
      </div>
      {git?.type === 'missing' ? <GitInstallActions git={git} /> : null}
    </div>
  )
}
