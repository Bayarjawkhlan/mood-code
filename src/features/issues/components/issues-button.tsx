import { CircleDotIcon } from 'lucide-react'
import { useEffect, useState } from 'react'

import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import type { ActiveLocation } from '@/features/workspace/types'
import { ipc } from '@/lib/ipc'

import { IssuesDialog } from './issues-dialog'

type RepoLookup = { root: string; repo: string | null }

export const IssuesButton = ({ location }: { location: ActiveLocation }) => {
  const [lookup, setLookup] = useState<RepoLookup | null>(null)
  const [isOpen, setIsOpen] = useState(false)

  useEffect(() => {
    let isCurrent = true
    const root = location.root
    ipc
      .issuesRepo(root)
      .catch(() => null)
      .then((repo) => {
        if (isCurrent) setLookup({ root, repo })
      })
    return () => {
      isCurrent = false
    }
  }, [location.root])

  const repo = lookup?.root === location.root ? lookup.repo : null
  const isKnown = lookup?.root === location.root
  const tooltip = repo ? 'Issues' : isKnown ? 'Issues: this project has no GitHub remote' : 'Issues'
  return (
    <>
      <Tooltip>
        <TooltipTrigger asChild>
          <span tabIndex={repo ? -1 : 0} className="inline-flex rounded focus-ring">
            <button
              type="button"
              aria-label="Issues"
              disabled={!repo}
              onClick={() => setIsOpen(true)}
              className="icon-action size-6! focus-ring disabled:pointer-events-none disabled:opacity-50"
            >
              <CircleDotIcon />
            </button>
          </span>
        </TooltipTrigger>
        <TooltipContent side="bottom">{tooltip}</TooltipContent>
      </Tooltip>
      {repo && isOpen ? (
        <IssuesDialog root={location.root} repo={repo} project={location.project} onClose={() => setIsOpen(false)} />
      ) : null}
    </>
  )
}
