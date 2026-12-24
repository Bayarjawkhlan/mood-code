import { useLingui } from '@lingui/react/macro'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { LayoutListIcon } from 'lucide-react'
// Registers the commands; nothing else imports it.
import '../commands'

type OpenInOneEditorProps = { command?: string; onOpen: () => void }

export const OpenInOneEditor = ({ command, onOpen }: OpenInOneEditorProps) => {
  const { t } = useLingui()
  return (
    <IconTooltip label={t`Open in one editor`} command={command}>
      <button
        type='button'
        aria-label={t`Open in one editor`}
        onClick={onOpen}
        className='icon-action size-6! shrink-0 focus-ring'
      >
        <LayoutListIcon />
      </button>
    </IconTooltip>
  )
}
