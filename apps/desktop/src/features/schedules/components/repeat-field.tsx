import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import type { Repeat } from '@/lib/ipc'

import { REPEAT_KINDS, WEEKDAYS } from '../constants'
import type { RepeatKind } from '../types'
import { formatWhen, type RepeatPreview, repeatOfKind, timeValue, timeZoneName, withTime } from '../utils'

type RepeatFieldProps = {
  value: Repeat
  preview: RepeatPreview
  onChange: (repeat: Repeat) => void
}

export const RepeatField = ({ value, preview, onChange }: RepeatFieldProps) => {
  const handleKindChange = (next: string) => {
    const kind = REPEAT_KINDS.find((option) => option.id === next)?.id
    if (kind) onChange(repeatOfKind(kind as RepeatKind, value))
  }

  const handleMinuteChange = (text: string) => {
    const minute = Number(text)
    if (value.type === 'hourly' && Number.isInteger(minute) && minute >= 0 && minute < 60)
      onChange({ ...value, minute })
  }

  const isValid = preview.error === null
  const now = Date.now()
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <Select value={value.type} onValueChange={handleKindChange}>
          <SelectTrigger id="schedule-repeat" className="w-32 text-[13px]">
            <SelectValue />
          </SelectTrigger>
          <SelectContent position="popper" align="start">
            <SelectGroup>
              {REPEAT_KINDS.map((option) => (
                <SelectItem key={option.id} value={option.id} className="text-[13px]">
                  {option.label}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
        {value.type === 'hourly' ? (
          <Label className="gap-1.5 font-normal text-muted-foreground">
            at minute
            <Input
              type="number"
              min={0}
              max={59}
              value={value.minute}
              onChange={(event) => handleMinuteChange(event.target.value)}
              className="w-16"
            />
          </Label>
        ) : null}
        {value.type === 'weekly' ? (
          <Select
            value={String(value.weekday)}
            onValueChange={(weekday) => onChange({ ...value, weekday: Number(weekday) })}
          >
            <SelectTrigger aria-label="Weekday" className="w-32 text-[13px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent position="popper" align="start">
              <SelectGroup>
                {WEEKDAYS.map((weekday, index) => (
                  <SelectItem key={weekday} value={String(index)} className="text-[13px]">
                    {weekday}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        ) : null}
        {value.type === 'daily' || value.type === 'weekdays' || value.type === 'weekly' ? (
          <Input
            type="time"
            aria-label="Time"
            value={timeValue(value.hour, value.minute)}
            onChange={(event) => onChange(withTime(value, event.target.value))}
            className="w-28"
          />
        ) : null}
        {value.type === 'custom' ? (
          <Input
            aria-label="Cron pattern"
            aria-invalid={!isValid}
            value={value.cron}
            placeholder="0 9 * * 1-5"
            spellCheck={false}
            autoComplete="off"
            onChange={(event) => onChange({ type: 'custom', cron: event.target.value })}
            className="w-44 font-mono"
          />
        ) : null}
      </div>
      {value.type === 'manual' ? (
        <p className="text-xs text-muted-foreground">Runs only when you press Run now.</p>
      ) : (
        <div className="flex flex-col gap-0.5 text-xs text-muted-foreground">
          {value.type === 'custom' ? <span>Minute, hour, day of month, month, day of week.</span> : null}
          {preview.error ? (
            <span className="text-destructive">{preview.error}</span>
          ) : (
            <span>Next: {preview.times.map((time) => formatWhen(time, now)).join(' · ') || '…'}</span>
          )}
          <span>Times are in {timeZoneName()}.</span>
        </div>
      )}
    </div>
  )
}
