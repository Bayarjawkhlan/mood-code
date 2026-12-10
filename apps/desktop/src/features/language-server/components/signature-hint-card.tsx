import { Trans } from '@lingui/react/macro'
import type { SignatureHint } from '../types'
import { Docs, Signature } from './hover-card'

type SignatureHintCardProps = { hint: SignatureHint; language: string }

export const SignatureHintCard = ({ hint, language }: SignatureHintCardProps) => {
  const position = hint.index + 1
  const { count } = hint

  return (
    <div className='flex max-h-60 w-max max-w-[min(36rem,80vw)] flex-col divide-y overflow-y-auto text-[13px]'>
      <div className='flex items-start'>
        <div className='min-w-0 flex-1'>
          <Signature code={hint.label} language={language} active={hint.active} />
        </div>
        {count > 1 ? (
          <span className='shrink-0 py-2 pr-3 text-xs text-muted-foreground tabular-nums'>
            <Trans>
              {position} of {count}
            </Trans>
          </span>
        ) : null}
      </div>
      {hint.docs ? <Docs markdown={hint.docs} /> : null}
    </div>
  )
}
