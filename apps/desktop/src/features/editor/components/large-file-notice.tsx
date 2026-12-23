import { Trans, useLingui } from '@lingui/react/macro'
import { InfoIcon } from 'lucide-react'

const MEGABYTE = 1024 * 1024

export const LargeFileNotice = ({ cutFrom }: { cutFrom: number | null }) => {
  const { i18n } = useLingui()

  const size = i18n.number((cutFrom ?? 0) / MEGABYTE, { maximumFractionDigits: 0 })
  return (
    <div
      role='status'
      className='flex shrink-0 items-start gap-2 border-b bg-sidebar px-3 py-1.5 text-xs text-muted-foreground'
    >
      <InfoIcon className='mt-px size-3.5 shrink-0' />
      <p className='min-w-0 flex-1'>
        {cutFrom === null ? (
          <Trans>This file is large, so it opens without colours, language help and wrapping.</Trans>
        ) : (
          <Trans>This file has {size} MB. Only its first part is here, for reading.</Trans>
        )}
      </p>
    </div>
  )
}
