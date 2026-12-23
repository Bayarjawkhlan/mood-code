import { Trans, useLingui } from '@lingui/react/macro'
import { useId, useState } from 'react'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { useNow } from '@/hooks/use-now'
import { useDateFormat } from '@/lib/dates'
import { useTranslate } from '@/lib/i18n'
import type { Repeat } from '@/lib/ipc'
import {
  MAX_EVERY_MINUTES,
  MIN_EVERY_MINUTES,
  PREVIEW_COUNT,
  PREVIEW_REFRESH_MS,
  REPEAT_KINDS,
  WEEKDAYS
} from '../constants'
import { formatWhen, timeZoneName, weekdayName } from '../labels'
import type { RepeatKind } from '../types'
import { cronShapeText, isCronShaped, repeatOfKind, timeValue, withTime } from '../utils'
import type { RepeatPreview } from '../utils'

const MONDAY_FIRST = [...WEEKDAYS.slice(1), 0]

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
  const errorId = useId()

  const handleKindChange = (next: string) => {
    const kind = REPEAT_KINDS.find((option) => option.id === next)?.id
    if (kind) onChange(repeatOfKind(kind, value))
  }

  // At least one day stays chosen.
  const handleWeekdaysChange = (next: Array<string>) => {
    if (value.type === 'weekly' && next.length > 0)
      onChange({ ...value, weekdays: WEEKDAYS.filter((weekday) => next.includes(String(weekday))) })
  }

  const error = value.type === 'custom' && !isCronShaped(value.cron) ? cronShapeText() : preview.error
  const next =
    preview.times
      .slice(0, PREVIEW_COUNT)
      .map((time) => formatWhen(time, now))
      .join(' · ') || '…'
  const zone = timeZoneName()
  return (
    <div className='flex flex-col gap-2'>
      <div className='flex flex-wrap items-center gap-2'>
        <Select value={value.type} onValueChange={handleKindChange}>
          <SelectTrigger id='schedule-repeat' className='w-44 text-[13px]'>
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
            <NumberInput
              label={t`Minute of the hour`}
              value={value.minute}
              min={0}
              max={59}
              onChange={(minute) => onChange({ ...value, minute })}
            />
          </Label>
        ) : null}
        {value.type === 'minutes' ? (
          <NumberInput
            label={t`Minutes between runs`}
            value={value.every}
            min={MIN_EVERY_MINUTES}
            max={MAX_EVERY_MINUTES}
            onChange={(every) => onChange({ ...value, every })}
          />
        ) : null}
        {value.type === 'weekly' ? (
          <ToggleGroup
            type='multiple'
            size='sm'
            variant='outline'
            aria-label={t`Weekdays`}
            value={value.weekdays.map(String)}
            onValueChange={handleWeekdaysChange}
          >
            {MONDAY_FIRST.map((weekday) => (
              <ToggleGroupItem
                key={weekday}
                value={String(weekday)}
                aria-label={weekdayName(weekday)}
                className='px-2 text-[12px]'
              >
                {weekdayName(weekday, 'short')}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        ) : null}
        {value.type === 'monthly' ? (
          <Label className='gap-1.5 font-normal text-muted-foreground'>
            <Trans>on day</Trans>
            <NumberInput
              label={t`Day of the month`}
              value={value.day}
              min={1}
              max={31}
              onChange={(day) => onChange({ ...value, day })}
            />
          </Label>
        ) : null}
        {value.type === 'daily' || value.type === 'weekdays' || value.type === 'weekly' || value.type === 'monthly' ? (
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
            aria-invalid={error !== null}
            aria-describedby={error === null ? undefined : errorId}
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
          {value.type === 'monthly' && value.day > 28 ? (
            <span>
              <Trans>In a shorter month it runs on the last day.</Trans>
            </span>
          ) : null}
          {error ? (
            <span id={errorId} role='alert' className='text-bad'>
              {error}
            </span>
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

type NumberInputProps = {
  label: string
  value: number
  min: number
  max: number
  onChange: (value: number) => void
}

// The text is its own state, so a number can be cleared and typed again; leaving the field shows what counts.
const NumberInput = ({ label, value, min, max, onChange }: NumberInputProps) => {
  const { t } = useLingui()
  const noteId = useId()

  const [text, setText] = useState(String(value))
  const [note, setNote] = useState<string | null>(null)

  const isAllowed = (candidate: string) => {
    const number = Number(candidate)
    return candidate !== '' && Number.isInteger(number) && number >= min && number <= max
  }

  const handleChange = (next: string) => {
    setText(next)
    if (isAllowed(next)) onChange(Number(next))
    setNote(next === '' || isAllowed(next) ? null : t`From ${min} to ${max} only`)
  }

  const handleBlur = () => {
    if (!isAllowed(text)) setNote(t`From ${min} to ${max} only, so it stays at ${value}`)
    setText(String(value))
  }

  return (
    <>
      <Input
        type='number'
        aria-label={label}
        aria-invalid={!isAllowed(text)}
        aria-describedby={note === null ? undefined : noteId}
        min={min}
        max={max}
        value={text}
        onChange={(event) => handleChange(event.target.value)}
        onBlur={handleBlur}
        className='w-20'
      />
      {note === null ? null : (
        <span id={noteId} role='alert' className='text-xs text-bad'>
          {note}
        </span>
      )}
    </>
  )
}
