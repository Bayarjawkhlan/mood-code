import { plural } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { Input } from '@/components/ui/input'
import { CHECK_SECS, DEFAULT_CHECK_SECS, MAX_RETRIES, MISSED_HOURS, TIME_LIMITS } from '../constants'
import { durationLabel } from '../labels'
import type { ScheduleDraft } from '../types'
import { EditorField, EditorRow } from './editor-layout'
import { OptionSelect } from './option-select'

// A brace inside a translated text would be read as one of its placeholders.
const CHECK_OUTPUT = '{check.output}'

const NO_LIMIT = 'none'

const RETRY_COUNTS = Array.from({ length: MAX_RETRIES + 1 }, (_, count) => count)

const DEFAULT_MISSED_HOURS = 4

type RunOptionsProps = { draft: ScheduleDraft; onChange: (patch: Partial<ScheduleDraft>) => void }

const withCurrent = (list: ReadonlyArray<number>, current: number | null | undefined) =>
  current == null || list.includes(current) ? list : [...list, current].sort((a, b) => a - b)

export const RunOptions = ({ draft, onChange }: RunOptionsProps) => {
  const { t } = useLingui()

  const { check, missed, overlap, retries, session, tell, timeLimitMinutes, workspace } = draft
  const hasTimes = draft.triggers.some(({ when }) => when.type === 'schedule' || when.type === 'once')
  const hours = missed.type === 'within' ? missed.hours : DEFAULT_MISSED_HOURS
  const limits = withCurrent(TIME_LIMITS, timeLimitMinutes)
  const checkSecs = withCurrent(CHECK_SECS, check?.timeoutSecs)

  const handleCommand = (command: string) =>
    onChange({ check: command === '' ? null : { command, timeoutSecs: check?.timeoutSecs ?? DEFAULT_CHECK_SECS } })

  return (
    <div className='flex flex-col'>
      <div className='flex flex-col gap-2 border-b border-line pb-3'>
        <EditorField
          label={t`Check first`}
          htmlFor='schedule-check'
          hint={
            <Trans>
              A command that runs in the folder before the agent. Exit code 0 starts the run; anything else skips it, so
              it costs nothing. What it prints is available as <span className='font-mono'>{CHECK_OUTPUT}</span>.
            </Trans>
          }
        >
          <div className='flex items-center gap-1.5'>
            <Input
              id='schedule-check'
              value={check?.command ?? ''}
              placeholder='git fetch && ! git diff --quiet HEAD origin/main'
              autoComplete='off'
              spellCheck={false}
              onChange={(event) => handleCommand(event.target.value)}
              className='h-8 min-w-0 flex-1 font-mono md:text-[12px]'
            />
            {check ? (
              <OptionSelect
                label={t`Longest time for the check`}
                value={String(check.timeoutSecs)}
                options={checkSecs.map((seconds) => ({ value: String(seconds), label: durationLabel(seconds) }))}
                onChange={(value) => onChange({ check: { ...check, timeoutSecs: Number(value) } })}
                className='w-32'
              />
            ) : null}
          </div>
        </EditorField>
      </div>
      <EditorRow label={t`If it fails`} hint={<Trans>Again after 1, 5 and 15 minutes, in the same run.</Trans>}>
        <OptionSelect
          label={t`If it fails`}
          value={String(retries)}
          options={RETRY_COUNTS.map((count) => ({
            value: String(count),
            label:
              count === 0 ? t`Do not try again` : plural(count, { one: 'Try # more time', other: 'Try # more times' })
          }))}
          onChange={(value) => onChange({ retries: Number(value) })}
          className='w-fit min-w-56'
        />
      </EditorRow>
      <EditorRow
        label={t`Time limit`}
        hint={<Trans>Counts working time, not time spent waiting for you or for a usage limit.</Trans>}
      >
        <OptionSelect
          label={t`Time limit`}
          value={timeLimitMinutes === null ? NO_LIMIT : String(timeLimitMinutes)}
          options={[
            { value: NO_LIMIT, label: t`None` },
            ...limits.map((minutes) => ({ value: String(minutes), label: durationLabel(minutes * 60) }))
          ]}
          onChange={(value) => onChange({ timeLimitMinutes: value === NO_LIMIT ? null : Number(value) })}
          className='w-fit min-w-56'
        />
      </EditorRow>
      <EditorRow
        label={t`If the last run is still going`}
        hint={
          overlap === 'parallel' && workspace !== 'worktree' ? (
            <span className='text-warn'>
              <Trans>Side by side needs a new worktree per run; without one it skips.</Trans>
            </span>
          ) : overlap === 'wait' ? (
            <Trans>One waits at most for a schedule, and up to 20 for events.</Trans>
          ) : undefined
        }
      >
        <OptionSelect
          label={t`If the last run is still going`}
          value={overlap}
          options={[
            { value: 'skip', label: t`Skip the new one` },
            { value: 'wait', label: t`Wait for it` },
            { value: 'parallel', label: t`Run side by side` }
          ]}
          onChange={(next) => onChange({ overlap: next })}
          className='w-fit min-w-56'
        />
      </EditorRow>
      {hasTimes ? (
        <EditorRow label={t`If this Mac was asleep`}>
          <OptionSelect
            label={t`If this Mac was asleep`}
            value={missed.type}
            options={[
              { value: 'run', label: t`Run once when it wakes` },
              { value: 'within', label: t`Run if not too late` },
              { value: 'skip', label: t`Skip it` }
            ]}
            onChange={(type) => onChange({ missed: type === 'within' ? { type, hours } : { type } })}
            className='w-fit min-w-56'
          />
          {missed.type === 'within' ? (
            <OptionSelect
              label={t`At most this late`}
              value={String(hours)}
              options={withCurrent(MISSED_HOURS, hours).map((count) => ({
                value: String(count),
                label: plural(count, { one: '# hour', other: '# hours' })
              }))}
              onChange={(value) => onChange({ missed: { type: 'within', hours: Number(value) } })}
              className='w-28'
            />
          ) : null}
        </EditorRow>
      ) : null}
      <EditorRow
        label={t`Thread`}
        hint={
          session === 'continue' ? (
            <Trans>The agent remembers earlier runs. The thread grows, and so does what each run costs.</Trans>
          ) : undefined
        }
      >
        <OptionSelect
          label={t`Thread`}
          value={session}
          options={[
            { value: 'fresh', label: t`A new one each run` },
            { value: 'continue', label: t`Continue the same one` }
          ]}
          onChange={(next) => onChange({ session: next })}
          className='w-fit min-w-56'
        />
      </EditorRow>
      <EditorRow label={t`Tell me`}>
        <OptionSelect
          label={t`Tell me`}
          value={tell}
          options={[
            { value: 'every', label: t`After every run` },
            { value: 'problems', label: t`If it fails or needs me` },
            { value: 'never', label: t`Never` }
          ]}
          onChange={(next) => onChange({ tell: next })}
          className='w-fit min-w-56'
        />
      </EditorRow>
    </div>
  )
}
