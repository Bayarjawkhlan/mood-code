import { useLingui } from '@lingui/react/macro'
import { useTranslate } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { ArrowLeftRightIcon } from 'lucide-react'
import { KIND_LABELS } from '../constants'
import { canFlipKind, flippedKind } from '../kinds'
import { kindHint } from '../labels'
import { isAuto } from '../recipes'
import { readsOnly } from '../runner'
import type { Job, JobKind } from '../types'
import { flipKind } from '../utils'

type KindFlipProps = { kind: JobKind; hint: string; onFlip: () => void; isInCard?: boolean; className?: string }

export const KindFlip = ({ kind, hint, onFlip, isInCard, className }: KindFlipProps) => {
  const { t } = useLingui()
  const translate = useTranslate()

  const label = translate(KIND_LABELS[kind])
  const other = translate(KIND_LABELS[flippedKind(kind)])
  return (
    <button
      type='button'
      data-no-carry
      tabIndex={isInCard ? -1 : undefined}
      title={hint}
      aria-label={t`Kind: ${label}. Change to ${other}`}
      onClick={onFlip}
      className={cn(
        'pointer-events-auto relative inline-flex shrink-0 items-center gap-1 rounded-[2px] text-fg2 focus-ring hover:text-foreground',
        className
      )}
    >
      {label}
      <ArrowLeftRightIcon aria-hidden className='size-2.5 text-muted-foreground' />
    </button>
  )
}

// Only with Auto: every other recipe says itself what happens, whatever kind of job it is.
export const JobKindMark = ({ job, isInCard, className }: { job: Job; isInCard?: boolean; className?: string }) => {
  const translate = useTranslate()

  if (!isAuto({ id: job.recipe })) return null
  const hint = kindHint({ ...job, canOnlyRead: job.kind !== 'research' || readsOnly(job) })
  if (canFlipKind(job))
    return (
      <KindFlip kind={job.kind} hint={hint} isInCard={isInCard} onFlip={() => flipKind(job.id)} className={className} />
    )
  return (
    <span title={hint} className={cn('shrink-0', className)}>
      {translate(KIND_LABELS[job.kind])}
    </span>
  )
}
