import { useLingui } from '@lingui/react/macro'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { useTranslate } from '@/lib/i18n'
import { RotateCcwIcon } from 'lucide-react'
import { isChanged } from '../changed'
import { resetSetting } from '../reset'
import { useSettings } from '../store'
import type { SettingsRowDef } from '../types'

// Takes no width, so it stays beside the title's last word instead of wrapping alone.
// Sits in an element with `group/setting`, whose hover and focus turn the dot into Reset.
export const ChangedMark = ({ row }: { row: SettingsRowDef }) => {
  const { t } = useLingui()
  const translate = useTranslate()
  const isShown = useSettings((state) => isChanged(state, row.field))

  // Reset takes its own button away, so the keyboard goes on from the setting itself.
  const handleReset = (event: React.MouseEvent<HTMLButtonElement>) => {
    const setting = event.currentTarget.closest('[data-setting]')
    resetSetting(row)
    setting
      ?.querySelector<HTMLElement>('[data-setting-control] :is(button, input, textarea):not([tabindex="-1"])')
      ?.focus()
  }

  if (!isShown) return null

  const title = translate(row.title)
  return (
    <span className='relative inline-block h-4 w-0 align-[-3px]'>
      <IconTooltip label={t`Reset`}>
        <button
          type='button'
          aria-label={t`Changed. Reset ${title}`}
          onClick={handleReset}
          className='absolute top-0 left-1.5 flex size-4 items-center justify-center rounded-sm text-muted-foreground focus-ring hover:text-foreground'
        >
          <span
            aria-hidden
            className='size-1.5 rounded-full bg-fg2 group-focus-within/setting:hidden group-hover/setting:hidden'
          />
          <RotateCcwIcon
            aria-hidden
            className='hidden size-3.5 group-focus-within/setting:block group-hover/setting:block'
          />
        </button>
      </IconTooltip>
    </span>
  )
}
