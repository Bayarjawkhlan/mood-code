import { Trans, useLingui } from '@lingui/react/macro'
import type { ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { useTranslate } from '@/lib/i18n'
import type { AutomationWhen, Repeat } from '@/lib/ipc'
import { CalendarClockIcon, ClockIcon, GitBranchIcon, PlusIcon, WebhookIcon, WorkflowIcon, XIcon } from 'lucide-react'
import {
  AFTER_OUTCOMES,
  AUTOMATION_EVENTS,
  DEFAULT_TIME,
  MAX_TRIGGERS,
  REPEAT_KINDS,
  TRIGGER_KINDS
} from '../constants'
import { useSchedules } from '../store'
import type { DraftTrigger, RepeatKind } from '../types'
import { fromLocalInput, newTrigger, toLocalInput, useRepeatPreview } from '../utils'
import { EditorField } from './editor-layout'
import { GithubFields } from './github-fields'
import { NightHint } from './night-hint'
import { OptionSelect } from './option-select'
import { RepeatField } from './repeat-field'
import { WebCallFields } from './web-call-fields'

type WhenKind = AutomationWhen['type']

const KIND_ICONS: Record<WhenKind, ReactNode> = {
  schedule: <ClockIcon />,
  once: <CalendarClockIcon />,
  github: <GitBranchIcon />,
  webCall: <WebhookIcon />,
  after: <WorkflowIcon />
}

// Having no trigger at all is what "manual" means here.
const SCHEDULE_REPEATS: ReadonlyArray<RepeatKind> = REPEAT_KINDS.map((kind) => kind.id).filter((id) => id !== 'manual')

const HOUR_MS = 3_600_000

const NIGHT_TIMES = 24

const freshWhen = (kind: WhenKind, repos: ReadonlyArray<string>, firstOther: string): AutomationWhen => {
  switch (kind) {
    case 'schedule':
      return { type: 'schedule', repeat: { type: 'daily', ...DEFAULT_TIME } }
    case 'once':
      return { type: 'once', at: Math.ceil(Date.now() / HOUR_MS) * HOUR_MS + HOUR_MS }
    case 'github':
      return { type: 'github', event: 'pullRequestOpened', repos: [...repos], filters: [] }
    case 'webCall':
      return { type: 'webCall' }
    case 'after':
      return { type: 'after', scheduleId: firstOther, outcome: 'finished' }
  }
}

type TriggerCardsProps = {
  scheduleId: string | null
  triggers: ReadonlyArray<DraftTrigger>
  // The GitHub repositories of the chosen folder.
  repos: ReadonlyArray<string>
  onChange: (triggers: Array<DraftTrigger>) => void
}

export const TriggerCards = ({ scheduleId, triggers, repos, onChange }: TriggerCardsProps) => {
  const { t } = useLingui()
  const translate = useTranslate()
  const schedules = useSchedules((state) => state.schedules)

  const handleAdd = (kind: WhenKind) => onChange([...triggers, newTrigger(freshWhen(kind, repos, others[0]?.id ?? ''))])

  const handleChange = (id: string, when: AutomationWhen) =>
    onChange(triggers.map((trigger) => (trigger.id === id ? { ...trigger, when } : trigger)))

  const others = schedules.filter((schedule) => schedule.id !== scheduleId)
  const hasWebCall = triggers.some((trigger) => trigger.when.type === 'webCall')
  const kinds = TRIGGER_KINDS.filter(
    (kind) => (kind.id !== 'webCall' || !hasWebCall) && (kind.id !== 'after' || others.length > 0)
  )
  return (
    <div className='flex flex-col gap-2.5'>
      {triggers.length === 0 ? (
        <p className='text-[13px] text-muted-foreground'>
          <Trans>Nothing starts it on its own yet, so it runs only when you press Run now.</Trans>
        </p>
      ) : (
        <ul className='flex flex-col gap-2.5'>
          {triggers.map((trigger) => {
            const kind = TRIGGER_KINDS.find((item) => item.id === trigger.when.type)
            const label = kind ? translate(kind.label) : trigger.when.type
            return (
              <li key={trigger.id} className='flex flex-col rounded-[3px] border border-line'>
                <div className='flex h-9 items-center gap-2 border-b border-line pr-1.5 pl-3 [&>svg]:size-3.5 [&>svg]:text-fg2'>
                  {KIND_ICONS[trigger.when.type]}
                  <h3 className='min-w-0 flex-1 truncate text-[13px] font-medium'>{label}</h3>
                  <IconTooltip label={t`Remove this trigger`}>
                    <button
                      type='button'
                      aria-label={t`Remove the trigger ${label}`}
                      onClick={() => onChange(triggers.filter((candidate) => candidate.id !== trigger.id))}
                      className='icon-action'
                    >
                      <XIcon />
                    </button>
                  </IconTooltip>
                </div>
                <div className='px-3 py-3'>
                  <TriggerFields
                    scheduleId={scheduleId}
                    when={trigger.when}
                    repos={repos}
                    others={others}
                    onChange={(when) => handleChange(trigger.id, when)}
                  />
                </div>
              </li>
            )
          })}
        </ul>
      )}
      {triggers.length < MAX_TRIGGERS ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button type='button' size='sm' variant='outline' className='w-fit'>
              <PlusIcon data-icon='inline-start' />
              <Trans>Add trigger</Trans>
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align='start' className='min-w-52'>
            {kinds.map((kind) => (
              <DropdownMenuItem key={kind.id} onSelect={() => handleAdd(kind.id)}>
                {KIND_ICONS[kind.id]}
                {translate(kind.label)}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
    </div>
  )
}

type TriggerFieldsProps = {
  scheduleId: string | null
  when: AutomationWhen
  repos: ReadonlyArray<string>
  others: ReadonlyArray<{ id: string; name: string }>
  onChange: (when: AutomationWhen) => void
}

const TriggerFields = ({ scheduleId, when, repos, others, onChange }: TriggerFieldsProps) => {
  const { t } = useLingui()
  const translate = useTranslate()

  switch (when.type) {
    case 'schedule':
      return <ScheduleFields repeat={when.repeat} onChange={(repeat) => onChange({ type: 'schedule', repeat })} />
    case 'once':
      return (
        <div className='flex flex-col gap-2'>
          <EditorField
            label={t`Date and time`}
            hint={<Trans>It runs once and then shows Completed, unless something else starts it too.</Trans>}
          >
            <Input
              type='datetime-local'
              aria-label={t`Date and time`}
              value={toLocalInput(when.at)}
              onChange={(event) => onChange({ type: 'once', at: fromLocalInput(event.target.value) ?? when.at })}
              className='w-56'
            />
          </EditorField>
          <NightHint times={[when.at]} />
        </div>
      )
    case 'github':
      return (
        <GithubFields
          when={when}
          events={AUTOMATION_EVENTS.map((event) => ({ value: event.id, label: translate(event.label) }))}
          suggested={repos}
          onChange={onChange}
        />
      )
    case 'webCall':
      return <WebCallFields scheduleId={scheduleId} />
    case 'after':
      return (
        <div className='flex flex-wrap items-center gap-2'>
          <OptionSelect
            label={t`Automation it runs after`}
            value={when.scheduleId}
            options={others.map((schedule) => ({ value: schedule.id, label: schedule.name }))}
            onChange={(otherId) => onChange({ ...when, scheduleId: otherId })}
            className='w-60'
          />
          <OptionSelect
            label={t`Which result`}
            value={when.outcome}
            options={AFTER_OUTCOMES.map((outcome) => ({ value: outcome.id, label: translate(outcome.label) }))}
            onChange={(outcome) => onChange({ ...when, outcome })}
            className='w-52'
          />
        </div>
      )
  }
}

type ScheduleFieldsProps = { repeat: Repeat; onChange: (repeat: Repeat) => void }

const ScheduleFields = ({ repeat, onChange }: ScheduleFieldsProps) => {
  const preview = useRepeatPreview(repeat, NIGHT_TIMES)

  return (
    <div className='flex flex-col gap-2'>
      <RepeatField value={repeat} preview={preview} onChange={onChange} kinds={SCHEDULE_REPEATS} />
      <NightHint times={preview.times} />
    </div>
  )
}
