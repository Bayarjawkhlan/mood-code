import { useLingui } from '@lingui/react/macro'
import { useEffect, useState } from 'react'
import { useSettings } from '@/features/settings/store'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { GITHUB_OFF } from '@/features/source-control/constants'
import type { ActiveLocation } from '@/features/workspace/types'
import { useTranslate } from '@/lib/i18n'
import { ipc } from '@/lib/ipc'
import { CircleDotIcon } from 'lucide-react'
import { IssuesDialog } from './issues-dialog'

type RepoLookup = { root: string; repo: string | null }

export const IssuesButton = ({ location }: { location: ActiveLocation }) => {
  const { t } = useLingui()
  const translate = useTranslate()
  const isGithubOn = useSettings((state) => state.scmProviders.includes('github'))

  const [lookup, setLookup] = useState<RepoLookup | null>(null)
  const [isOpen, setIsOpen] = useState(false)

  useEffect(() => {
    let isCurrent = true
    const root = location.root
    void ipc
      .issuesRepo(root)
      .catch(() => null)
      .then((repo) => {
        if (isCurrent) setLookup({ root, repo })
      })
    return () => {
      isCurrent = false
    }
  }, [location.root])

  const repo = isGithubOn && lookup?.root === location.root ? lookup.repo : null
  const isKnown = lookup?.root === location.root
  const githubOff = translate(GITHUB_OFF)
  const tooltip = !isGithubOn
    ? t`Issues: ${githubOff}`
    : repo
      ? t`Issues`
      : isKnown
        ? t`Issues: this project has no GitHub remote`
        : t`Issues`
  return (
    <>
      <IconTooltip label={tooltip}>
        <span tabIndex={repo ? -1 : 0} className='inline-flex rounded focus-ring'>
          <button
            type='button'
            aria-label={t`Issues`}
            disabled={!repo}
            onClick={() => setIsOpen(true)}
            className='icon-action size-6! focus-ring disabled:pointer-events-none disabled:opacity-50'
          >
            <CircleDotIcon />
          </button>
        </span>
      </IconTooltip>
      {repo && isOpen ? (
        <IssuesDialog root={location.root} repo={repo} project={location.project} onClose={() => setIsOpen(false)} />
      ) : null}
    </>
  )
}
