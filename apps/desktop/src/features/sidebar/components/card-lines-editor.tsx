import { Trans, useLingui } from '@lingui/react/macro'
import { Switch } from '@/components/ui/switch'
import { useSettings } from '@/features/settings/store'
import { useTranslate } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { ArrowDownIcon, ArrowUpIcon } from 'lucide-react'
import { CARD_LINE_LABELS } from '../constants'
import { moveCardLine } from '../row-layout'
import type { CardLineId } from '../row-layout'
import { RowButton } from './row-button'

export const CardLinesEditor = () => {
  const { t } = useLingui()
  const translate = useTranslate()
  const isOn = useSettings((state) => state.hoverCard)
  const lines = useSettings((state) => state.hoverCardLines)
  const update = useSettings((state) => state.update)

  const setShown = (id: CardLineId, shown: boolean) =>
    update({ hoverCardLines: lines.map((line) => (line.id === id ? { ...line, shown } : line)) })

  return (
    <div className='flex flex-col gap-3'>
      <label className='flex items-center gap-3 text-[13px]'>
        <span className='flex-1'>
          <Trans>Show a card when hovering a thread</Trans>
        </span>
        <Switch checked={isOn} onCheckedChange={(hoverCard) => update({ hoverCard })} />
      </label>
      <ul className={cn('flex flex-col rounded-[3px] border border-line', !isOn && 'opacity-50')}>
        <li className='flex h-9 items-center border-b border-line px-2.5 text-[12.5px] text-muted-foreground'>
          <Trans>The title, and what the thread needs from you, always show.</Trans>
        </li>
        {lines.map((line, index) => {
          const { label, icon: Icon } = CARD_LINE_LABELS[line.id]
          const name = translate(label)
          return (
            <li key={line.id} className='flex h-9 items-center gap-2.5 border-b border-line px-2.5 last:border-b-0'>
              <Icon aria-hidden className='size-3.5 shrink-0 text-muted-foreground' />
              <span className={cn('min-w-0 flex-1 truncate text-[13px]', !line.shown && 'text-muted-foreground')}>
                {name}
              </span>
              <RowButton
                label={t`Move ${name} up`}
                disabled={!isOn || index === 0}
                onClick={() => update({ hoverCardLines: moveCardLine(lines, line.id, index - 1) })}
              >
                <ArrowUpIcon />
              </RowButton>
              <RowButton
                label={t`Move ${name} down`}
                disabled={!isOn || index === lines.length - 1}
                onClick={() => update({ hoverCardLines: moveCardLine(lines, line.id, index + 1) })}
              >
                <ArrowDownIcon />
              </RowButton>
              <Switch
                aria-label={name}
                disabled={!isOn}
                checked={line.shown}
                onCheckedChange={(shown) => setShown(line.id, shown)}
              />
            </li>
          )
        })}
      </ul>
    </div>
  )
}
