import { Trans, useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { Switch } from '@/components/ui/switch'
import { ReviewText } from './review-text'

type PartChoiceProps = {
  title: string
  detail: string
  text: string
  isOn: boolean
  onChange: (isOn: boolean) => void
}

export const PartChoice = ({ title, detail, text, isOn, onChange }: PartChoiceProps) => {
  const { t } = useLingui()

  const [isOpen, setIsOpen] = useState(false)

  return (
    <li className='flex flex-col gap-2 border-b border-line py-2 last:border-b-0'>
      <div className='flex items-start gap-3'>
        <div className='flex min-w-0 flex-1 flex-col'>
          <span className='text-[13px] wrap-anywhere'>{title}</span>
          <span className='text-[12px] wrap-anywhere text-muted-foreground'>{detail}</span>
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
        <Switch size='sm' checked={isOn} onCheckedChange={onChange} aria-label={title} className='mt-0.5' />
      </div>
      {isOpen ? <ReviewText text={text} className='max-h-72 overflow-y-auto' /> : null}
    </li>
  )
}
