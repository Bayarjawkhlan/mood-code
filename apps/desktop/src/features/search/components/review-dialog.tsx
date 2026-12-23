import { Trans, useLingui } from '@lingui/react/macro'
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { InlineDiff } from '@/features/editor/components/inline-diff'
import { baseName } from '@/features/files/paths'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { useTranslate } from '@/lib/i18n'
import type { SearchFile } from '@/lib/ipc'
import { ChevronDownIcon, ChevronUpIcon } from 'lucide-react'
import { REFUSAL_LABELS } from '../constants'
import { problemText } from '../problems'
import { sortedFiles, tickedIn, withFilesTicked } from '../results'
import { useSearch } from '../store'
import type { Ticks } from '../types'
import { loadPreview, relativeFolder, replaceFiles, replaceable } from '../utils'

type Preview = { kind: 'diff'; before: string; after: string } | { kind: 'message'; text: string }

type Shown = Preview & { of: SearchFile | undefined; ticks: Ticks }

export const ReviewDialog = ({ root, path }: { root: string; path: string }) => {
  const { t } = useLingui()
  const translate = useTranslate()
  const changes = useSearch((state) => state.changes)
  const files = useSearch((state) => state.changes?.prepared.files ?? state.files)
  const ticks = useSearch((state) => state.changes?.ticks ?? state.ticks)
  const setSearchTicks = useSearch((state) => state.setTicks)
  const setChanges = useSearch((state) => state.setChanges)
  const setReviewing = useSearch((state) => state.setReviewing)
  const canReplace = useSearch((state) => replaceable(root, state) !== null)

  const [shown, setShown] = useState<Shown | null>(null)

  const sorted = sortedFiles(files)
  const index = sorted.findIndex((file) => file.path === path)
  const file = sorted[index]
  // The diff of an earlier version, or of other ticks, says nothing about what would be written now.
  const isShown = shown !== null && shown.of === file && shown.ticks === ticks

  useEffect(() => {
    let cancelled = false
    const show = (next: Preview) => {
      if (!cancelled) setShown({ ...next, of: file, ticks })
    }
    loadPreview(root, path)
      ?.then((preview) => {
        if (preview.type === 'done') show({ kind: 'diff', before: preview.before, after: preview.after })
        else if (preview.type === 'problem') show({ kind: 'message', text: problemText(preview.problem) })
        else show({ kind: 'message', text: translate(REFUSAL_LABELS[preview.reason.type]) })
      })
      .catch((error: unknown) => show({ kind: 'message', text: String(error) }))
    return () => {
      cancelled = true
    }
  }, [root, path, file, ticks, translate])

  // Replaced, or its last match is gone: the next file takes its place, and after the last one the dialog closes.
  useEffect(() => {
    if (!file) setReviewing(null)
  }, [file, setReviewing])

  if (!file) return null

  const goTo = (at: number) => {
    const next = sorted[at]
    if (next) setReviewing(next.path)
  }

  const handleReplace = () => {
    goTo(index + 1 < sorted.length ? index + 1 : index - 1)
    void replaceFiles(root, [file])
  }

  const setTicks = (next: Ticks) => (changes ? setChanges({ ...changes, ticks: next }) : setSearchTicks(next))

  const name = baseName(path)
  const position = index + 1
  const total = sorted.length
  const isOn = tickedIn(file, ticks) > 0
  return (
    <Dialog open onOpenChange={(open) => !open && setReviewing(null)}>
      <DialogContent
        className='flex max-h-[85vh] flex-col gap-3 sm:max-w-4xl'
        // The first button would open its tooltip.
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          if (event.currentTarget instanceof HTMLElement) event.currentTarget.focus()
        }}
      >
        <DialogHeader>
          <DialogTitle className='truncate pr-6'>{name}</DialogTitle>
          <DialogDescription className='truncate'>{relativeFolder(root, path) || path}</DialogDescription>
        </DialogHeader>
        <div className='min-h-24 flex-1 overflow-hidden rounded border border-line'>
          {shown?.kind === 'diff' ? (
            shown.before === shown.after ? (
              <p className='p-4 text-[13px] text-muted-foreground'>
                <Trans>The replacement is the same as the text, so nothing changes here.</Trans>
              </p>
            ) : (
              <InlineDiff path={path} original={shown.before} modified={shown.after} className='max-h-[60vh]' />
            )
          ) : shown ? (
            <p className='p-4 text-[13px] text-muted-foreground'>{shown.text}</p>
          ) : null}
        </div>
        <DialogFooter className='flex-row items-center sm:justify-start'>
          <IconTooltip label={t`Previous file`} side='top'>
            <Button
              size='icon-sm'
              variant='outline'
              aria-label={t`Previous file`}
              disabled={index <= 0}
              onClick={() => goTo(index - 1)}
            >
              <ChevronUpIcon />
            </Button>
          </IconTooltip>
          <IconTooltip label={t`Next file`} side='top'>
            <Button
              size='icon-sm'
              variant='outline'
              aria-label={t`Next file`}
              disabled={index + 1 >= total}
              onClick={() => goTo(index + 1)}
            >
              <ChevronDownIcon />
            </Button>
          </IconTooltip>
          <span className='text-[12px] text-muted-foreground tabular-nums'>{t`${position} of ${total}`}</span>
          <span className='flex-1' />
          {file.locked ? (
            <span className='text-[12px] text-muted-foreground'>{translate(REFUSAL_LABELS[file.locked.type])}</span>
          ) : (
            <>
              <Button variant='outline' size='sm' onClick={() => setTicks(withFilesTicked([file], ticks, !isOn))}>
                {isOn ? <Trans>Leave this file out</Trans> : <Trans>Tick this file</Trans>}
              </Button>
              {changes ? null : (
                <Button size='sm' disabled={!isOn || !isShown || !canReplace} onClick={handleReplace}>
                  <Trans>Replace in this file</Trans>
                </Button>
              )}
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
