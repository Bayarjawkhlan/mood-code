import { Trans } from '@lingui/react/macro'

export const Unsaved = () => (
  <span className='flex shrink-0 items-center gap-1.5 font-mono text-[11px] text-warn'>
    <span aria-hidden className='size-1.5 rounded-full bg-warn' />
    <Trans>Not saved</Trans>
  </span>
)
