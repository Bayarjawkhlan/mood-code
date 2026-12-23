import { plural } from '@lingui/core/macro'
import { Plural, Trans, useLingui } from '@lingui/react/macro'
import { useEffect, useRef } from 'react'
import type { KeyboardEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { isInside, relativeTo } from '@/features/files/paths'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { useTranslate } from '@/lib/i18n'
import type { FileOp } from '@/lib/ipc'
import { ArrowLeftIcon } from 'lucide-react'
import { applyChanges, canApply, closeChanges } from '../changes'
import { REFUSAL_LABELS } from '../constants'
import { tickedIn } from '../results'
import type { ChangesPlan } from '../types'
import { matchesIn } from '../utils'

const OpLine = ({ root, op }: { root: string; op: FileOp }) => {
  const name = (path: string) => (isInside(root, path) ? relativeTo(root, path) : path)
  switch (op.type) {
    case 'create': {
      const path = name(op.path)
      return <Trans>New file {path}</Trans>
    }
    case 'move': {
      const [from, to] = [name(op.from), name(op.to)]
      return (
        <Trans>
          {from} becomes {to}
        </Trans>
      )
    }
    case 'delete': {
      const path = name(op.path)
      return <Trans>{path} is deleted</Trans>
    }
  }
}

export const ChangesHeader = ({ changes }: { changes: ChangesPlan }) => {
  const { t } = useLingui()
  const translate = useTranslate()
  const applyRef = useRef<HTMLButtonElement>(null)

  const { root, label, prepared, ticks, isWriting } = changes
  const isReady = canApply(changes)

  useEffect(() => {
    applyRef.current?.focus()
  }, [prepared])

  const handleKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Escape') return
    event.preventDefault()
    closeChanges()
  }

  const { from, to } = label
  const title = label.kind === 'rename' ? t`Rename ${from} to ${to}` : from
  const locked = prepared.files.filter((file) => file.locked).length
  const matches = matchesIn(prepared.files, ticks)
  const places = plural(matches, { one: '# place', other: '# places' })
  const files = plural(prepared.files.filter((file) => tickedIn(file, ticks) > 0).length, {
    one: '# file',
    other: '# files'
  })
  return (
    <section
      aria-label={title}
      onKeyDown={handleKeyDown}
      className='flex shrink-0 flex-col gap-1.5 border-b border-line px-1.5 pt-1.5 pb-2 text-[12px]'
    >
      <div className='flex h-6 items-center gap-1'>
        <IconTooltip label={t`Cancel`}>
          <button
            type='button'
            aria-label={t`Cancel`}
            onClick={closeChanges}
            className='icon-action size-6! shrink-0 focus-ring'
          >
            <ArrowLeftIcon />
          </button>
        </IconTooltip>
        <span title={title} className='min-w-0 flex-1 truncate text-[13px]'>
          {title}
        </span>
      </div>
      <p aria-live='polite' className='px-1.5 text-muted-foreground'>
        {t`${places} in ${files}`}
        {locked > 0 ? (
          <>
            {'. '}
            <Plural value={locked} one='# file cannot be changed.' other='# files cannot be changed.' />
          </>
        ) : null}
      </p>
      {prepared.ops.length > 0 ? (
        <ul className='flex max-h-32 flex-col gap-0.5 overflow-y-auto px-1.5 break-words text-fg2'>
          {prepared.ops.map((op) => (
            <li key={op.type === 'move' ? op.from : op.path}>
              <OpLine root={root} op={op} />
            </li>
          ))}
        </ul>
      ) : null}
      {prepared.refused.length > 0 ? (
        <div role='alert' className='px-1.5 break-words text-destructive'>
          <Trans>This cannot be done, so nothing will be changed:</Trans>
          <ul>
            {prepared.refused.map(({ path, reason }) => (
              <li key={path}>
                {isInside(root, path) ? relativeTo(root, path) : path}: {translate(REFUSAL_LABELS[reason.type])}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <div className='flex flex-wrap gap-1.5 px-1.5'>
        <Button ref={applyRef} size='xs' disabled={!isReady} onClick={() => void applyChanges()}>
          {isWriting ? <Spinner className='size-3' /> : null}
          {matches === 0 ? (
            <Trans>Apply</Trans>
          ) : label.kind === 'rename' ? (
            <Plural value={matches} one='Rename # place' other='Rename # places' />
          ) : (
            <Plural value={matches} one='Change # place' other='Change # places' />
          )}
        </Button>
        <Button size='xs' variant='outline' onClick={closeChanges}>
          <Trans>Cancel</Trans>
        </Button>
      </div>
    </section>
  )
}
