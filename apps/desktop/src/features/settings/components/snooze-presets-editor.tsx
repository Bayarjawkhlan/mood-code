import { Trans, useLingui } from '@lingui/react/macro'
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from '@/components/ui/input-group'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import {
  MAX_SNOOZE_MINUTES,
  MAX_SNOOZE_PRESETS,
  SNOOZE_ADD_CANDIDATES,
  SNOOZE_DAYS,
  SNOOZE_UNITS
} from '@/features/workspace/constants'
import type { SnoozePreset, SnoozeUnit } from '@/features/workspace/types'
import {
  resolveSnoozePreset,
  snoozeChoices,
  snoozeDayLabel,
  snoozePresetId,
  snoozeUnitLabel,
  splitSnoozeMinutes
} from '@/features/workspace/utils'
import { MinusIcon, PlusIcon, XIcon } from 'lucide-react'
import { useSettings } from '../store'

const AFTER = 'after'
const NOW_TICK_MS = 30_000

const clampMinutes = (minutes: number) => Math.min(MAX_SNOOZE_MINUTES, Math.max(1, Math.round(minutes)))

// Soonest first, as the menu lists them; options with no wake now (a passed Today) go last.
const sortPresets = (presets: ReadonlyArray<SnoozePreset>, now: Date) =>
  presets
    .map((preset) => ({ preset, until: resolveSnoozePreset(preset, now)?.until ?? Number.POSITIVE_INFINITY }))
    .sort((a, b) => a.until - b.until)
    .map((entry) => entry.preset)

type AmountInputProps = { amount: number; unit: SnoozeUnit; label: string; onChange: (amount: number) => void }

const AmountInput = ({ amount, unit, label, onChange }: AmountInputProps) => {
  const { t } = useLingui()
  const [draft, setDraft] = useState(String(amount))
  const [shownAmount, setShownAmount] = useState(amount)

  if (amount !== shownAmount) {
    setShownAmount(amount)
    setDraft(String(amount))
  }

  const unitMinutes = SNOOZE_UNITS.find((candidate) => candidate.id === unit)?.minutes ?? 1
  const max = Math.floor(MAX_SNOOZE_MINUTES / unitMinutes)

  const commit = () => {
    const next = Number(draft)
    if (Number.isInteger(next) && next >= 1) onChange(Math.min(max, next))
    else setDraft(String(amount))
  }

  return (
    // A stepper button at its bound is disabled, and InputGroup would dim the whole field for it.
    <InputGroup className='h-8 w-28 has-disabled:bg-(--input-background) has-disabled:opacity-100 dark:has-disabled:bg-(--input-background)'>
      <InputGroupAddon>
        <InputGroupButton
          size='icon-xs'
          aria-label={t`Fewer ${label}`}
          disabled={amount <= 1}
          onClick={() => onChange(amount - 1)}
        >
          <MinusIcon />
        </InputGroupButton>
      </InputGroupAddon>
      <InputGroupInput
        aria-label={label}
        inputMode='numeric'
        value={draft}
        onChange={(event) => setDraft(event.target.value.replace(/\D/g, ''))}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') commit()
        }}
        className='text-center tabular-nums md:text-[13px]'
      />
      <InputGroupAddon align='inline-end'>
        <InputGroupButton
          size='icon-xs'
          aria-label={t`More ${label}`}
          disabled={amount >= max}
          onClick={() => onChange(amount + 1)}
        >
          <PlusIcon />
        </InputGroupButton>
      </InputGroupAddon>
    </InputGroup>
  )
}

type PresetFieldsProps = { preset: SnoozePreset; index: number; onChange: (preset: SnoozePreset) => void }

const PresetFields = ({ preset, index, onChange }: PresetFieldsProps) => {
  const { t } = useLingui()
  const handleWhenChange = (when: string) => {
    if (when === AFTER) {
      if (preset.kind !== 'after') onChange({ kind: 'after', minutes: 60 })
      return
    }
    const day = SNOOZE_DAYS.find((candidate) => candidate === when)
    if (day) onChange({ kind: 'at', day, time: preset.kind === 'at' ? preset.time : '09:00' })
  }

  const when = preset.kind === 'after' ? AFTER : preset.day
  const { amount, unit } = splitSnoozeMinutes(preset.kind === 'after' ? preset.minutes : 60)
  const position = index + 1
  const unitName = snoozeUnitLabel(unit.id, 2)
  return (
    <div className='flex items-center gap-2'>
      <Select value={when} onValueChange={handleWhenChange}>
        <SelectTrigger aria-label={t`Option ${position}: when`} className='w-32 text-[13px]'>
          <SelectValue>{when === AFTER ? t`In` : snoozeDayLabel(when)}</SelectValue>
        </SelectTrigger>
        <SelectContent position='popper' align='start'>
          <SelectGroup>
            <SelectItem value={AFTER} className='text-[13px]'>
              <Trans>In</Trans>
            </SelectItem>
            {SNOOZE_DAYS.map((day) => (
              <SelectItem key={day} value={day} className='text-[13px]'>
                {snoozeDayLabel(day)}
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
      {preset.kind === 'after' ? (
        <>
          <AmountInput
            amount={amount}
            unit={unit.id}
            label={t`Option ${position}: ${unitName}`}
            onChange={(next) => onChange({ kind: 'after', minutes: clampMinutes(next * unit.minutes) })}
          />
          <Select
            value={unit.id}
            onValueChange={(next) => {
              const picked = SNOOZE_UNITS.find((candidate) => candidate.id === next)
              if (picked) onChange({ kind: 'after', minutes: clampMinutes(amount * picked.minutes) })
            }}
          >
            <SelectTrigger aria-label={t`Option ${position}: unit`} className='w-28 text-[13px]'>
              <SelectValue>{snoozeUnitLabel(unit.id, amount)}</SelectValue>
            </SelectTrigger>
            <SelectContent position='popper' align='start'>
              <SelectGroup>
                {SNOOZE_UNITS.map((candidate) => (
                  <SelectItem key={candidate.id} value={candidate.id} className='text-[13px]'>
                    {snoozeUnitLabel(candidate.id, amount)}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </>
      ) : (
        <>
          <span className='text-xs text-muted-foreground'>
            <Trans>at</Trans>
          </span>
          <Input
            type='time'
            aria-label={t`Option ${position}: time`}
            value={preset.time}
            onChange={(event) => {
              if (/^\d\d:\d\d$/.test(event.target.value)) onChange({ ...preset, time: event.target.value })
            }}
            className='w-28 tabular-nums md:text-[13px]'
          />
        </>
      )}
    </div>
  )
}

type SnoozePresetsEditorProps = { id: string; describedBy: string }

export const SnoozePresetsEditor = ({ id, describedBy }: SnoozePresetsEditorProps) => {
  const { t } = useLingui()
  const presets = useSettings((state) => state.snoozePresets)
  const update = useSettings((state) => state.update)

  const [now, setNow] = useState(() => new Date())

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), NOW_TICK_MS)
    return () => clearInterval(timer)
  }, [])

  const save = (next: Array<SnoozePreset>) => update({ snoozePresets: next })

  const handleChange = (index: number, preset: SnoozePreset) =>
    save(presets.map((current, candidate) => (candidate === index ? preset : current)))

  const handleRemove = (index: number) => save(presets.filter((_, candidate) => candidate !== index))

  const handleAdd = () => {
    const used = new Set(presets.map(snoozePresetId))
    const next = SNOOZE_ADD_CANDIDATES.find((candidate) => !used.has(snoozePresetId(candidate)))
    save([...presets, next ?? { kind: 'after', minutes: 60 }])
  }

  // Rows sort like the menu only once focus leaves the list, so a row never moves under the pointer mid-edit.
  const handleBlur = (event: React.FocusEvent<HTMLDivElement>) => {
    const next = event.relatedTarget
    if (next instanceof Node && event.currentTarget.contains(next)) return
    if (next instanceof Element && next.closest('[data-slot="select-content"]')) return
    const sorted = sortPresets(presets, new Date())
    if (sorted.some((preset, index) => preset !== presets[index])) save(sorted)
  }

  const seenIds = new Set<string>()
  const seenWakes = new Set<number>()
  const previews = presets.map((preset) => {
    const choice = resolveSnoozePreset(preset, now)
    if (choice === null) return { note: t`Passed for today` }
    if (seenIds.has(choice.id)) return { note: t`Duplicate of an option above` }
    const minute = Math.floor(choice.until / 60_000)
    if (seenWakes.has(minute)) return { note: t`Same time as an option above` }
    seenIds.add(choice.id)
    seenWakes.add(minute)
    return { label: choice.label, when: choice.when }
  })
  const menu = snoozeChoices(presets, now).map((choice) => choice.label)
  return (
    <div
      id={id}
      role='group'
      aria-describedby={describedBy}
      onBlur={handleBlur}
      className='flex w-full flex-col gap-1.5'
    >
      {presets.map((preset, index) => {
        const preview = previews[index]
        return (
          <div key={index} role='group' aria-label={t`Snooze option ${index + 1}`} className='flex items-center gap-2'>
            <PresetFields preset={preset} index={index} onChange={(next) => handleChange(index, next)} />
            <div className='ml-auto flex min-w-0 items-center gap-2 text-xs text-muted-foreground'>
              {preview && 'label' in preview ? (
                <span className='truncate'>
                  <span className='text-foreground'>{preview.label}</span>
                  <span className='ps-2 tabular-nums'>{preview.when}</span>
                </span>
              ) : (
                <span className='truncate'>{preview?.note}</span>
              )}
              <Button
                variant='ghost'
                size='icon-xs'
                aria-label={t`Remove snooze option ${index + 1}`}
                disabled={presets.length <= 1}
                onClick={() => handleRemove(index)}
              >
                <XIcon />
              </Button>
            </div>
          </div>
        )
      })}
      <p className='pt-1 text-xs text-muted-foreground'>
        {menu.length > 0 ? (
          <Trans>Menu now: {menu.join(' · ')}</Trans>
        ) : (
          <Trans>Menu now: no options left for today</Trans>
        )}
      </p>
      <div>
        <Button
          variant='ghost'
          size='sm'
          disabled={presets.length >= MAX_SNOOZE_PRESETS}
          onClick={handleAdd}
          className='text-[13px] text-muted-foreground'
        >
          <PlusIcon data-icon='inline-start' />
          <Trans>Add option</Trans>
        </Button>
      </div>
    </div>
  )
}
