import { GitBranchIcon, MinusIcon, PlusIcon, Undo2Icon } from 'lucide-react'
import { useState } from 'react'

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
import { useEditor } from '@/features/editor/store'
import { baseName } from '@/features/files/utils'
import type { Project } from '@/features/workspace/types'

import { useGit } from '../store'
import type { ChangedFile, ChangeGroup } from '../types'
import { changedFiles, discardPaths, stagePaths, unstagePaths } from '../utils'
import { ChangeRow } from './change-row'

type GitViewProps = { project: Project }

const GROUP_TITLES: Record<ChangeGroup, string> = { staged: 'Staged changes', unstaged: 'Changes' }

export const GitView = ({ project }: GitViewProps) => {
  const status = useGit((state) => state.status)
  const numstat = useGit((state) => state.numstat)
  const openDiff = useEditor((state) => state.openDiff)

  const [discarding, setDiscarding] = useState<ChangedFile | null>(null)

  const root = project.path

  const handleDiscard = () => {
    if (discarding) void discardPaths(root, [discarding.path])
    setDiscarding(null)
  }

  if (!status) return <p className="p-3 text-xs text-muted-foreground">Loading git status…</p>
  if (!status.isRepo) return <p className="p-3 text-xs text-muted-foreground">This folder is not a git repository.</p>

  const groups = changedFiles(status, numstat)
  const total = status.files.length
  return (
    <div className="flex flex-col gap-2 p-2">
      <div className="flex items-center gap-1.5 px-1 text-xs font-medium">
        <GitBranchIcon className="size-3.5 text-muted-foreground" />
        <span className="truncate">{status.branch ?? 'Detached HEAD'}</span>
        <span className="ml-auto shrink-0 text-muted-foreground">
          {total === 1 ? '1 file changed' : `${total} files changed`}
        </span>
      </div>
      {total === 0 ? (
        <p className="px-1 text-xs text-muted-foreground">No changes. The working tree is clean.</p>
      ) : null}
      {(['staged', 'unstaged'] as const).map((group) =>
        groups[group].length === 0 ? null : (
          <section key={group} aria-label={GROUP_TITLES[group]} className="flex flex-col">
            <div className="group/header flex h-6 items-center gap-1 px-1 text-[11px] font-medium tracking-wide text-muted-foreground uppercase">
              <span className="truncate">{GROUP_TITLES[group]}</span>
              <span className="rounded-full bg-sidebar-accent px-1.5 text-[10px] text-foreground tabular-nums">
                {groups[group].length}
              </span>
              <button
                type="button"
                aria-label={group === 'staged' ? 'Unstage all' : 'Stage all'}
                title={group === 'staged' ? 'Unstage all' : 'Stage all'}
                onClick={() => {
                  const paths = groups[group].map((file) => file.path)
                  void (group === 'staged' ? unstagePaths(root, paths) : stagePaths(root, paths))
                }}
                className="icon-action focus-ring ml-auto"
              >
                {group === 'staged' ? <MinusIcon /> : <PlusIcon />}
              </button>
            </div>
            <ul className="flex flex-col">
              {groups[group].map((file) => (
                <ChangeRow
                  key={`${group}:${file.path}`}
                  file={file}
                  group={group}
                  onOpen={() => openDiff(root, file.path)}
                  onStage={() => void stagePaths(root, [file.path])}
                  onUnstage={() => void unstagePaths(root, [file.path])}
                  onDiscard={() => setDiscarding(file)}
                />
              ))}
            </ul>
          </section>
        )
      )}
      <AlertDialog open={discarding !== null} onOpenChange={(open) => (open ? null : setDiscarding(null))}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Discard changes to {discarding ? baseName(discarding.path) : ''}?</AlertDialogTitle>
            <AlertDialogDescription>
              {discarding?.change === 'untracked'
                ? 'This file is new, so discarding deletes it. This cannot be undone.'
                : 'Its unstaged changes are lost. This cannot be undone.'}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={handleDiscard}>
              <Undo2Icon />
              {discarding?.change === 'untracked' ? 'Delete file' : 'Discard'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
