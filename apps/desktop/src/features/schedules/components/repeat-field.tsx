import { Trans, useLingui } from '@lingui/react/macro'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useNow } from '@/hooks/use-now'
import { useDateFormat } from '@/lib/dates'
import { useTranslate } from '@/lib/i18n'
import type { Repeat } from '@/lib/ipc'
import { PREVIEW_REFRESH_MS, REPEAT_KINDS, WEEKDAYS } from '../constants'
import type { RepeatKind } from '../types'
import { formatWhen, repeatOfKind, timeValue, timeZoneName, weekdayName, withTime } from '../utils'
import type { RepeatPreview } from '../utils'

type RepeatFieldProps = {
  value: Repeat
  preview: RepeatPreview
  onChange: (repeat: Repeat) => void
  kinds?: ReadonlyArray<RepeatKind>
}

export const RepeatField = ({ value, preview, onChange, kinds }: RepeatFieldProps) => {
  const { t } = useLingui()
  const translate = useTranslate()
  useDateFormat()
  const now = useNow(PREVIEW_REFRESH_MS)

  const handleKindChange = (next: string) => {
    const kind = REPEAT_KINDS.find((option) => option.id === next)?.id
    if (kind) onChange(repeatOfKind(kind, value))
  }

  const handleMinuteChange = (text: string) => {
    const minute = Number(text)
    if (value.type === 'hourly' && Number.isInteger(minute) && minute >= 0 && minute < 60)
      onChange({ ...value, minute })
  }

  const isValid = preview.error === null
  const next = preview.times.map((time) => formatWhen(time, now)).join(' · ') || '…'
  const zone = timeZoneName()
  return (
    <div className='flex flex-col gap-2'>
      <div className='flex flex-wrap items-center gap-2'>
        <Select value={value.type} onValueChange={handleKindChange}>
          <SelectTrigger id='schedule-repeat' className='w-32 text-[13px]'>
            <SelectValue />
          </SelectTrigger>
          <SelectContent position='popper' align='start'>
            <SelectGroup>
              {REPEAT_KINDS.filter((option) => kinds?.includes(option.id) ?? true).map((option) => (
                <SelectItem key={option.id} value={option.id} className='text-[13px]'>
                  {translate(option.label)}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
        {value.type === 'hourly' ? (
          <Label className='gap-1.5 font-normal text-muted-foreground'>
            <Trans>at minute</Trans>
            <Input
              type='number'
              min={0}
              max={59}
              value={value.minute}
              onChange={(event) => handleMinuteChange(event.target.value)}
              className='w-16'
            />
          </Label>
        ) : null}
        {value.type === 'weekly' ? (
          <Select
            value={String(value.weekday)}
            onValueChange={(weekday) => onChange({ ...value, weekday: Number(weekday) })}
          >
            <SelectTrigger aria-label={t`Weekday`} className='w-32 text-[13px]'>
              <SelectValue />
            </SelectTrigger>
            <SelectContent position='popper' align='start'>
              <SelectGroup>
                {WEEKDAYS.map((weekday) => (
                  <SelectItem key={weekday} value={String(weekday)} className='text-[13px]'>
                    {weekdayName(weekday)}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        ) : null}
        {value.type === 'daily' || value.type === 'weekdays' || value.type === 'weekly' ? (
          <Input
            type='time'
            aria-label={t`Time`}
            value={timeValue(value.hour, value.minute)}
            onChange={(event) => onChange(withTime(value, event.target.value))}
            className='w-28'
          />
        ) : null}
        {value.type === 'custom' ? (
          <Input
            aria-label={t`Cron pattern`}
            aria-invalid={!isValid}
            value={value.cron}
            placeholder='0 9 * * 1-5'
            spellCheck={false}
            autoComplete='off'
            onChange={(event) => onChange({ type: 'custom', cron: event.target.value })}
            className='w-44 font-mono'
          />
        ) : null}
      </div>
      {value.type === 'manual' ? (
        <p className='text-xs text-muted-foreground'>
          <Trans>Runs only when you press Run now.</Trans>
        </p>
      ) : (
        <div className='flex flex-col gap-0.5 text-xs text-muted-foreground'>
          {value.type === 'custom' ? (
            <span>
              <Trans>Minute, hour, day of month, month, day of week.</Trans>
            </span>
          ) : null}
          {preview.error ? (
            <span className='text-destructive'>{preview.error}</span>
          ) : (
            <span>
              <Trans>Next: {next}</Trans>
            </span>
          )}
          <span>
            <Trans>Times are in {zone}.</Trans>
          </span>
        </div>
      )}
    </div>
  )
}
