import { Plural } from '@lingui/react/macro'
import { useState } from 'react'
import { Input } from '@/components/ui/input'
import { useSettings } from '../store'

type PomodoroNumberProps = {
  field: 'pomodoroFocusMinutes' | 'pomodoroBreakMinutes' | 'pomodoroLongBreakMinutes' | 'pomodoroLongBreakEvery'
  range: { min: number; max: number }
  id: string
  describedBy: string
}

export const PomodoroNumber = ({ field, range, id, describedBy }: PomodoroNumberProps) => {
  const value = useSettings((state) => state[field])
  const update = useSettings((state) => state.update)

  // Clamped only on leaving the field: "25" passes through "2", which is under the shortest focus.
  const [draft, setDraft] = useState<string | null>(null)

  const handleCommit = () => {
    const next = Number.parseInt(draft ?? '', 10)
    setDraft(null)
    if (Number.isFinite(next)) update({ [field]: Math.min(range.max, Math.max(range.min, next)) })
  }

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') handleCommit()
  }

  return (
    <div className='flex items-center gap-2 text-[13px] text-muted-foreground'>
      <Input
        id={id}
        aria-describedby={describedBy}
        type='number'
        inputMode='numeric'
        min={range.min}
        max={range.max}
        step={1}
        value={draft ?? value}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={handleCommit}
        onKeyDown={handleKeyDown}
        className='h-7 w-16 font-mono tabular-nums md:text-[13px]'
      />
      {field === 'pomodoroLongBreakEvery' ? null : <Plural value={value} one='minute' other='minutes' />}
    </div>
  )
}
