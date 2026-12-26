import { Trans, useLingui } from '@lingui/react/macro'
import { Button } from '@/components/ui/button'
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { Switch } from '@/components/ui/switch'
import { formatWhen, runStatusLabel } from '@/features/schedules/labels'
import { useNarrow } from '@/hooks/use-narrow'
import { useDateFormat } from '@/lib/dates'
import type { Bot, Trigger } from '@/lib/ipc'
import { cn } from '@/lib/utils'
import { ActivityIcon, ClockIcon, PlusIcon } from 'lucide-react'
import { MIN_TRIGGER_EDITOR_WIDTH, MIN_TRIGGER_LIST_WIDTH } from '../constants'
import { useBots } from '../store'
import { isNewKey, triggerKey } from '../trigger-form'
import type { TriggerRun } from '../types'
import { setTriggerEnabled, triggerWhenLabel, useNextRuns } from '../utils'
import { leftChannels } from '../views'
import { TriggerEditor } from './trigger-editor'
import { Unsaved } from './unsaved'

const WATCHED = { schedule: '', github: 'GitHub', linear: 'Linear', slack: 'Slack' }

type BotTriggersProps = { bot: Bot; now: number }

export const BotTriggers = ({ bot, now }: BotTriggersProps) => {
  const { t } = useLingui()

  const selection = useBots((state) => state.openTriggers[bot.id] ?? null)
  const openTrigger = useBots((state) => state.openTrigger)
  const runs = useBots((state) => state.runs)
  const drafts = useBots((state) => state.triggerDrafts[bot.id])
  const nextRuns = useNextRuns(bot)
  const [ref, isNarrow] = useNarrow(MIN_TRIGGER_LIST_WIDTH + MIN_TRIGGER_EDITOR_WIDTH)

  const open = selection?.kind === 'trigger' ? (bot.triggers.find((item) => item.id === selection.id) ?? null) : null
  const starter = selection?.kind === 'new' ? (selection.starter ?? null) : null
  const isEditing = selection?.kind === 'new' || open !== null
  const openKey = (selection?.kind === 'new' ? selection.draftKey : undefined) ?? triggerKey(open, starter)
  const unfinished = Object.entries(drafts ?? {}).filter(([key]) => isNewKey(key))
  const name = bot.name

  const handleUnfinished = (draftKey: string) => {
    const from = bot.starterTriggers.find((item) => triggerKey(null, item) === draftKey)
    openTrigger(bot.id, { kind: 'new', draftKey, ...(from && { starter: from }) })
  }

  return (
    <div ref={ref} className='flex h-full min-w-0'>
      <section className={cn('flex min-w-0 flex-1 flex-col', isNarrow && isEditing && 'hidden')}>
        <header className='flex h-12 shrink-0 items-center gap-2.5 border-b border-line px-6'>
          <h1 className='text-[14px] font-medium'>
            <Trans>Triggers</Trans>
          </h1>
          <p className='min-w-0 flex-1 truncate text-[12.5px] text-muted-foreground'>
            <Trans>What starts work without you asking</Trans>
          </p>
          <Button size='sm' variant='secondary' onClick={() => openTrigger(bot.id, { kind: 'new' })}>
            <PlusIcon data-icon='inline-start' />
            <Trans>New trigger</Trans>
          </Button>
        </header>
        {bot.paused ? (
          <p className='border-b border-line bg-raise/50 px-6 py-2 text-[12.5px] text-fg2'>
            <Trans>{name} is paused, so its triggers do not fire. Resume it in the sidebar.</Trans>
          </p>
        ) : null}
        {bot.triggers.length === 0 && unfinished.length === 0 ? (
          <Empty className='min-h-0 flex-1'>
            <EmptyHeader>
              <EmptyMedia variant='icon'>
                <ClockIcon />
              </EmptyMedia>
              <EmptyTitle className='text-[13px]'>
                <Trans>No triggers yet</Trans>
              </EmptyTitle>
              <EmptyDescription className='text-xs'>
                <Trans>
                  A trigger gives {name} work on a schedule, such as a weekday triage. You can also ask in its chat:
                  “every weekday at 9, triage new issues”.
                </Trans>
              </EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              <Button size='sm' onClick={() => openTrigger(bot.id, { kind: 'new' })}>
                <PlusIcon />
                <Trans>New trigger</Trans>
              </Button>
            </EmptyContent>
          </Empty>
        ) : (
          <ul aria-label={t`Triggers`} className='min-h-0 flex-1 overflow-y-auto'>
            {bot.triggers.map((trigger) => (
              <TriggerRow
                key={trigger.id}
                bot={bot}
                trigger={trigger}
                lastRun={runs[trigger.id]?.[0] ?? null}
                nextAt={nextRuns[trigger.id] ?? null}
                now={now}
                isOpen={open?.id === trigger.id}
                isUnsaved={drafts?.[trigger.id] !== undefined}
                onOpen={() => openTrigger(bot.id, { kind: 'trigger', id: trigger.id })}
              />
            ))}
            {unfinished.map(([key, draft]) => (
              <li key={key} className={cn('border-b border-line', isEditing && openKey === key && 'bg-raise')}>
                <button
                  type='button'
                  aria-current={isEditing && openKey === key ? 'true' : undefined}
                  onClick={() => handleUnfinished(key)}
                  className='flex w-full items-center gap-3 px-6 py-3 text-left focus-ring hover:bg-raise/60'
                >
                  <PlusIcon aria-hidden className='size-4 shrink-0 text-muted-foreground' />
                  <span className='min-w-0 flex-1 truncate text-[13.5px] font-medium'>
                    {draft.name === undefined || draft.name.trim() === '' ? t`New trigger` : draft.name}
                  </span>
                  <Unsaved />
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
      {isEditing ? (
        <TriggerEditor
          key={openKey}
          bot={bot}
          trigger={open}
          starter={starter}
          draftKey={openKey}
          isAlone={isNarrow}
          now={now}
          onClose={() => openTrigger(bot.id, null)}
          onCreated={(id) => openTrigger(bot.id, { kind: 'trigger', id })}
        />
      ) : null}
    </div>
  )
}

type TriggerRowProps = {
  bot: Bot
  trigger: Trigger
  lastRun: TriggerRun | null
  nextAt: number | null
  now: number
  isOpen: boolean
  isUnsaved: boolean
  onOpen: () => void
}

const TriggerRow = ({ bot, trigger, lastRun, nextAt, now, isOpen, isUnsaved, onOpen }: TriggerRowProps) => {
  const { t } = useLingui()
  useDateFormat()

  const left = useBots((state) => state.services.slack?.leftChannels)

  const missing = leftChannels([trigger], left)
  const watched = WATCHED[trigger.when.type]
  const Icon = trigger.when.type === 'schedule' ? ClockIcon : ActivityIcon
  const name = trigger.name
  const when = triggerWhenLabel(trigger, bot.handle)
  const next = nextAt === null ? null : formatWhen(nextAt, now)
  const last = lastRun === null ? null : formatWhen(lastRun.startedAt, now)
  const status = lastRun === null ? null : runStatusLabel(lastRun, lastRun.isStuck)
  return (
    <li
      className={cn(
        'relative flex items-start gap-3 border-b border-line px-6 py-3 hover:bg-raise/60',
        isOpen && 'bg-raise'
      )}
    >
      <button
        type='button'
        aria-current={isOpen ? 'true' : undefined}
        aria-label={t`${name}, ${when}`}
        onClick={onOpen}
        className='absolute inset-0 focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset'
      />
      <Icon aria-hidden className='pointer-events-none mt-0.5 size-4 shrink-0 text-muted-foreground' />
      <div className='pointer-events-none flex min-w-0 flex-1 flex-col gap-0.5'>
        <span className='flex min-w-0 items-center gap-2'>
          <span className='min-w-0 truncate text-[13.5px] font-medium'>{trigger.name}</span>
          {isUnsaved ? <Unsaved /> : null}
        </span>
        <span className='truncate text-[12.5px] text-fg2'>{when}</span>
        <span className='truncate font-mono text-[11.5px] text-muted-foreground'>
          {last !== null && status !== null ? (
            <Trans>
              Ran {last} · {status}
            </Trans>
          ) : null}
          {last !== null && next !== null ? ' · ' : null}
          {next !== null ? <Trans>Next {next}</Trans> : null}
          {last === null && next === null ? (
            trigger.proposal ? (
              <span className='text-warn'>
                <Trans>Waits for your approval</Trans>
              </span>
            ) : bot.paused ? (
              <Trans>Paused with the bot</Trans>
            ) : trigger.enabled && trigger.when.type !== 'schedule' ? (
              <Trans>Watching {watched}</Trans>
            ) : (
              <Trans>Off</Trans>
            )
          ) : null}
        </span>
        {missing === '' ? null : (
          <span className='text-[12px] text-warn'>
            <Trans>The app is no longer in {missing}. Invite it there with /invite.</Trans>
          </span>
        )}
      </div>
      {trigger.proposal ? null : (
        <Switch
          checked={trigger.enabled}
          aria-label={trigger.enabled ? t`Turn off ${name}` : t`Turn on ${name}`}
          onCheckedChange={(enabled) => void setTriggerEnabled(bot.id, trigger.id, enabled)}
          className='relative mt-0.5'
        />
      )}
    </li>
  )
}
