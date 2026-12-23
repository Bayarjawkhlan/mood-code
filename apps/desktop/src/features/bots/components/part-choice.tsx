import { Trans, useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { Switch } from '@/components/ui/switch'
import { cn } from '@/lib/utils'
import { privateSpans } from '../private'
import type { PrivateNames } from '../private'
import { MarkedText } from './marked-text'
import { ReviewText } from './review-text'

type PartChoiceProps = {
  title: string
  detail: string
  text: string
  isOn: boolean
  onChange: (isOn: boolean) => void
  // For a share: the text starts open and in full, with what may be private marked.
  sharedNames?: PrivateNames
  problem?: string | null
  isDisabled?: boolean
}

export const PartChoice = ({
  title,
  detail,
  text,
  isOn,
  onChange,
  sharedNames,
  problem = null,
  isDisabled = false
}: PartChoiceProps) => {
  const { t } = useLingui()

  const [isOpen, setIsOpen] = useState(sharedNames !== undefined && isOn)

  const spansOf = (value: string) => (sharedNames ? privateSpans(value, sharedNames) : [])
  return (
    <li className='flex flex-col gap-2 border-b border-line py-2 last:border-b-0'>
      <div className='flex items-start gap-3'>
        <div className='flex min-w-0 flex-1 flex-col'>
          <span className='text-[13px] wrap-anywhere'>
            <MarkedText text={title} spans={spansOf(title)} />
          </span>
          <span className='text-[12px] wrap-anywhere text-muted-foreground'>{detail}</span>
          {problem === null ? null : <span className='text-[12px] text-warn'>{problem}</span>}
        </div>
        <button
          type='button'
          aria-expanded={isOpen}
          aria-label={isOpen ? t`Hide ${title}` : t`Show ${title}`}
          onClick={() => setIsOpen((open) => !open)}
          className='shrink-0 rounded-[3px] px-1 text-[12px] text-muted-foreground focus-ring hover:text-foreground'
        >
          {isOpen ? <Trans>Hide</Trans> : <Trans>Show</Trans>}
        </button>
        <Switch
          size='sm'
          checked={isOn}
          disabled={isDisabled}
          onCheckedChange={onChange}
          aria-label={title}
          className='mt-0.5'
        />
      </div>
      {isOpen ? (
        <ReviewText text={text} spans={spansOf(text)} className={cn(!sharedNames && 'max-h-72 overflow-y-auto')} />
      ) : null}
    </li>
  )
}
