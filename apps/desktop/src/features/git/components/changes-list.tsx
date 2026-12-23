import { Trans, useLingui } from '@lingui/react/macro'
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
import { baseName } from '@/features/files/paths'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { useTranslate } from '@/lib/i18n'
import { MinusIcon, PlusIcon, Undo2Icon } from 'lucide-react'
import { GROUP_TITLES } from '../constants'
import { useGit } from '../store'
import type { ChangeGroup, ChangedFile } from '../types'
import { changedFiles, discardPaths, isConflict, stagePaths, unstagePaths } from '../utils'
import { ChangeRow } from './change-row'

export const ChangesList = ({ root }: { root: string }) => {
  const { t } = useLingui()
  const translate = useTranslate()
  const status = useGit((state) => state.status)
  const openDiff = useEditor((state) => state.openDiff)

  const [discarding, setDiscarding] = useState<ChangedFile | null>(null)

  const handleDiscard = () => {
    if (discarding) void discardPaths(root, [discarding.path])
    setDiscarding(null)
  }

  if (!status) return null

  const groups = changedFiles(status)
  const discardName = discarding ? baseName(discarding.path) : ''
  const shown: Array<ChangeGroup> = groups.staged.length > 0 ? ['staged', 'unstaged'] : ['unstaged']
  return (
    <div className='flex flex-col gap-2'>
      {shown.map((group) => (
        <section key={group} aria-label={translate(GROUP_TITLES[group])} className='flex flex-col'>
          <div className='flex h-6 items-center gap-1.5 px-1 text-[11px] font-medium tracking-wide text-muted-foreground uppercase'>
            <span className='truncate'>{translate(GROUP_TITLES[group])}</span>
            <span className='rounded-sm bg-sidebar-accent px-1.5 text-[10px] text-foreground tabular-nums'>
              {groups[group].length}
            </span>
            {groups[group].length > 0 ? (
              <IconTooltip label={group === 'staged' ? t`Unstage all` : t`Stage all`}>
                <button
                  type='button'
                  aria-label={group === 'staged' ? t`Unstage all` : t`Stage all`}
                  onClick={() => {
                    const paths = groups[group].map((file) => file.path)
                    void (group === 'staged' ? unstagePaths(root, paths) : stagePaths(root, paths))
                  }}
                  className='ml-auto icon-action focus-ring'
                >
                  {group === 'staged' ? <MinusIcon /> : <PlusIcon />}
                </button>
              </IconTooltip>
            ) : null}
          </div>
          {groups[group].length === 0 ? (
            <p className='px-1 py-1 text-xs text-muted-foreground'>
              {group === 'unstaged' && groups.staged.length === 0 && !status.files.some(isConflict)
                ? t`No changes. The working tree is clean.`
                : t`None.`}
            </p>
          ) : (
            <ul className='flex flex-col'>
              {groups[group].map((file) => (
                <ChangeRow
                  key={`${group}:${file.path}`}
                  file={file}
                  group={group}
                  onOpen={(isPreview) => openDiff(root, file.path, { isPreview })}
                  onStage={() => void stagePaths(root, [file.path])}
                  onUnstage={() => void unstagePaths(root, [file.path])}
                  onDiscard={() => setDiscarding(file)}
                />
              ))}
            </ul>
          )}
        </section>
      ))}
      <AlertDialog open={discarding !== null} onOpenChange={(open) => (open ? null : setDiscarding(null))}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t`Discard changes to ${discardName}?`}</AlertDialogTitle>
            <AlertDialogDescription>
              {discarding?.change === 'untracked'
                ? t`This file is new, so discarding deletes it. Undo brings it back until this window closes, not later.`
                : t`Its unstaged changes are taken out. Undo brings them back until this window closes, not later.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>
              <Trans>Cancel</Trans>
            </AlertDialogCancel>
            <AlertDialogAction variant='destructive' onClick={handleDiscard}>
              <Undo2Icon />
              {discarding?.change === 'untracked' ? t`Delete file` : t`Discard`}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
