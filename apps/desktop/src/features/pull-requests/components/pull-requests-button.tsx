import { useLingui } from '@lingui/react/macro'
import { useSettings } from '@/features/settings/store'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { GitPullRequestIcon } from 'lucide-react'
import { openPullRequests } from '../utils'

export const PullRequestsButton = () => {
  const { t } = useLingui()
  const isGithubOn = useSettings((state) => state.scmProviders.includes('github'))

  if (!isGithubOn) return null
  return (
    <IconTooltip label={t`Pull requests`}>
      <button
        type='button'
        aria-label={t`Pull requests`}
        onClick={() => openPullRequests()}
        className='icon-action size-6! focus-ring'
      >
        <GitPullRequestIcon />
      </button>
    </IconTooltip>
  )
}
