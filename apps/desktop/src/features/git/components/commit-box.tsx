import { Trans, useLingui } from '@lingui/react/macro'
import { ChevronDownIcon, CloudUploadIcon, GitCommitHorizontalIcon, PencilLineIcon, SparklesIcon } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { ButtonGroup } from '@/components/ui/button-group'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Spinner } from '@/components/ui/spinner'
import { Textarea } from '@/components/ui/textarea'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'

import { useGit } from '../store'
import { amendLastCommit, generateIntoBox, startCommit } from '../utils'

export const CommitBox = ({ root }: { root: string }) => {
  const { t } = useLingui()
  const message = useGit((state) => state.messages[root] ?? '')
  const setMessage = useGit((state) => state.setMessage)
  const busy = useGit((state) => state.busy)
  const branch = useGit((state) => state.status?.branch ?? null)

  const handleKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== 'Enter' || !(event.metaKey || event.ctrlKey)) return
    event.preventDefault()
    startCommit(root, 'commit')
  }

  const placeholder = branch ? t`Message (⌘↵ to commit on "${branch}")` : t`Message (⌘↵ to commit)`
  const isCommitting = busy?.action === 'commit' || busy?.action === 'amend'
  const isGenerating = busy?.action === 'generate'
  return (
    <div className="flex flex-col gap-1.5">
      <div className="relative">
        <Textarea
          value={message}
          onChange={(event) => setMessage(root, event.target.value)}
          onKeyDown={handleKeyDown}
          aria-label={t`Commit message`}
          placeholder={placeholder}
          spellCheck={false}
          className="max-h-48 min-h-16 resize-none pr-8 text-xs md:text-xs"
        />
        <IconTooltip label={t`Generate commit message`} side="left">
          <button
            type="button"
            aria-label={t`Generate commit message`}
            disabled={busy !== null}
            onClick={() => void generateIntoBox(root)}
            className="icon-action focus-ring absolute top-1.5 right-1.5 size-6! disabled:opacity-50"
          >
            {isGenerating ? <Spinner /> : <SparklesIcon />}
          </button>
        </IconTooltip>
      </div>
      <ButtonGroup className="w-full">
        <Button size="sm" className="flex-1" disabled={busy !== null} onClick={() => startCommit(root, 'commit')}>
          {isCommitting ? <Spinner /> : <GitCommitHorizontalIcon />}
          {isCommitting ? (busy.step ?? t`Committing…`) : t`Commit`}
        </Button>
        <DropdownMenu>
          <IconTooltip label={t`More commit actions`}>
            <DropdownMenuTrigger asChild>
              <Button size="icon-sm" aria-label={t`More commit actions`} disabled={busy !== null}>
                <ChevronDownIcon />
              </Button>
            </DropdownMenuTrigger>
          </IconTooltip>
          <DropdownMenuContent align="end" className="min-w-48">
            <DropdownMenuItem onSelect={() => startCommit(root, 'commit')}>
              <GitCommitHorizontalIcon />
              <Trans>Commit</Trans>
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => startCommit(root, 'commitPush')}>
              <CloudUploadIcon />
              <Trans>Commit & push</Trans>
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => void amendLastCommit(root)}>
              <PencilLineIcon />
              <Trans>Amend last commit</Trans>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </ButtonGroup>
    </div>
  )
}
