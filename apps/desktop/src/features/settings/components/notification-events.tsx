import { Trans } from '@lingui/react/macro'
import { StatusRing } from '@/components/status-ring'
import { Checkbox } from '@/components/ui/checkbox'
import { useTranslate } from '@/lib/i18n'
import { NOTIFICATION_RINGS } from '../constants'
import { useSettings } from '../store'
import type { SettingsRowDef } from '../types'
import { ChangedMark } from './changed-mark'

export const NotificationEvents = ({ rows }: { rows: ReadonlyArray<SettingsRowDef> }) => (
  <section className='flex flex-col'>
    <div className='grid grid-cols-[minmax(0,1fr)_112px] items-end border-b border-line pb-2'>
      <h3 className='label'>
        <Trans>When</Trans>
      </h3>
      <span className='text-center text-[12.5px] text-fg2'>
        <Trans>System</Trans>
      </span>
    </div>
    {rows.map((row) => (
      <EventRow key={row.field} row={row} />
    ))}
  </section>
)

const EventRow = ({ row }: { row: SettingsRowDef }) => {
  const translate = useTranslate()
  const isOn = useSettings((state) => state[row.field] === true)
  const update = useSettings((state) => state.update)

  const ring = NOTIFICATION_RINGS.find((entry) => entry.field === row.field)?.ring ?? 'idle'
  const id = `setting-${row.field}`
  return (
    <div
      data-setting
      className='group/setting grid min-h-16 grid-cols-[minmax(0,1fr)_112px] items-center border-b border-line py-3'
    >
      <div className='flex min-w-0 gap-2.5'>
        <StatusRing state={ring} className='mt-0.5 shrink-0' />
        <div className='flex min-w-0 flex-col gap-1'>
          <div className='leading-5'>
            <label htmlFor={id} className='text-[13.5px] leading-5 font-medium text-foreground'>
              {translate(row.title)}
            </label>
            <ChangedMark row={row} />
          </div>
          <span id={`${id}-description`} className='text-[12.5px] leading-4.5 text-muted-foreground'>
            {translate(row.description)}
          </span>
        </div>
      </div>
      <div data-setting-control className='flex justify-center'>
        <Checkbox
          id={id}
          aria-describedby={`${id}-description`}
          checked={isOn}
          onCheckedChange={(checked) => update({ [row.field]: checked === true })}
        />
      </div>
    </div>
  )
}
