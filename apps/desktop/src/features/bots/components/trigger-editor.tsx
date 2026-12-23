import { plural } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import type { FormEvent, ReactNode } from 'react'
import { useState } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { Segmented } from '@/components/segmented'
import { StatusRing } from '@/components/status-ring'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { AccessPicker } from '@/features/composer/components/access-picker'
import { GithubFields } from '@/features/schedules/components/github-fields'
import { OptionSelect } from '@/features/schedules/components/option-select'
import { RepeatField } from '@/features/schedules/components/repeat-field'
import { MAX_RETRIES } from '@/features/schedules/constants'
import { formatWhen, runRing, runStatusLabel } from '@/features/schedules/labels'
import { useRepeatPreview } from '@/features/schedules/utils'
import { ACCESS_OPTIONS } from '@/features/settings/constants'
import { formatCost } from '@/features/threads/tool-runs'
import { useDateFormat } from '@/lib/dates'
import { useTranslate } from '@/lib/i18n'
import type { Access, Bot, Repeat, StarterTrigger, Trigger, TriggerWhen, WorkIn } from '@/lib/ipc'
import { PlayIcon, ShieldIcon, XIcon } from 'lucide-react'
import {
  ENABLED_TRIGGER_KINDS,
  GITHUB_EVENTS,
  TRIGGER_KINDS,
  TRIGGER_REPEAT_KINDS,
  TRIGGER_VARIABLES,
  WORK_IN_KINDS
} from '../constants'
import { useBots } from '../store'
import { testTrigger } from '../trigger-runs'
import type { TriggerKind, TriggerRun, WorkInKind } from '../types'
import {
  approveTrigger,
  createTrigger,
  deleteTrigger,
  githubEventLabel,
  setTriggerEnabled,
  showChatOfThread,
  updateTrigger
} from '../utils'
import { defaultTriggerLabel } from '../views'

const RUNS_SHOWN = 10

const DEFAULT_REPEAT: Repeat = { type: 'weekdays', hour: 9, minute: 0 }

const KIND_OPTIONS = TRIGGER_KINDS.map((kind) => ({ ...kind, disabled: !ENABLED_TRIGGER_KINDS.includes(kind.id) }))

type GithubWhen = Extract<TriggerWhen, { type: 'github' }>

const labelFilter = (bot: Bot) => ({
  field: 'label' as const,
  op: 'is' as const,
  value: defaultTriggerLabel(bot.handle)
})

const newGithub = (event: GithubWhen['event'], bot: Bot): GithubWhen => ({
  type: 'github',
  event,
  repos: bot.github.repos,
  filters: event === 'issueLabeled' ? [labelFilter(bot)] : []
})

const workInValue = (workIn: WorkIn) => (workIn.type === 'chat' ? 'chat' : `${workIn.type}:${workIn.projectId}`)

const parseWorkIn = (value: string): WorkIn => {
  const [type, projectId] = value.split(':') as [WorkInKind, string | undefined]
  if (type === 'chat' || projectId === undefined) return { type: 'chat' }
  return { type, projectId }
}

type TriggerEditorProps = {
  bot: Bot
  trigger: Trigger | null
  // The starter a new trigger is made from; it leaves the bot's list once the trigger is saved.
  starter: StarterTrigger | null
  now: number
  onClose: () => void
  onCreated: (triggerId: string) => void
}

export const TriggerEditor = ({ bot, trigger, starter, now, onClose, onCreated }: TriggerEditorProps) => {
  const { t } = useLingui()
  const translate = useTranslate()
  const navigate = useNavigate()
  useDateFormat()

  const runs = useBots((state) => (trigger ? state.runs[trigger.id] : undefined))

  const from = trigger ?? starter

  const [name, setName] = useState(from?.name ?? '')
  const [whenKind, setWhenKind] = useState<TriggerKind>(from?.when.type ?? 'schedule')
  const [repeat, setRepeat] = useState<Repeat>(from?.when.type === 'schedule' ? from.when.repeat : DEFAULT_REPEAT)
  const [github, setGithub] = useState<GithubWhen>(
    trigger?.when.type === 'github'
      ? trigger.when
      : newGithub(starter?.when.type === 'github' ? starter.when.event : 'ciFailed', bot)
  )
  const [prompt, setPrompt] = useState(from?.prompt ?? '')
  const [workIn, setWorkIn] = useState<WorkIn>(trigger?.workIn ?? { type: 'chat' })
  const [access, setAccess] = useState<Access>(
    trigger?.access ?? (from?.when.type === 'github' ? 'supervised' : bot.accessOwner)
  )
  const [enabled, setEnabled] = useState(trigger?.enabled ?? true)
  const [overlap, setOverlap] = useState<Trigger['overlap']>(
    trigger?.overlap ?? (from?.when.type === 'github' ? 'wait' : 'skip')
  )
  const [retries, setRetries] = useState(trigger?.retries ?? 0)
  const [isSaving, setIsSaving] = useState(false)
  const [isConfirmingDelete, setIsConfirmingDelete] = useState(false)
  const preview = useRepeatPreview(repeat)

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault()
    if (isSaving) return
    setIsSaving(true)
    const draft = { name, when, prompt, workIn, access, enabled, overlap, retries }
    const saved = trigger ? await updateTrigger(bot.id, trigger.id, draft) : await createTrigger(bot.id, draft, starter)
    setIsSaving(false)
    if (saved && !trigger) onCreated(saved.id)
  }

  const handleKind = (next: TriggerKind) => {
    setWhenKind(next)
    if (trigger) return
    setAccess(next === 'github' ? 'supervised' : bot.accessOwner)
    setOverlap(next === 'github' ? 'wait' : 'skip')
  }

  // Issue labeled needs a label to look for, so it starts with the bot's own.
  const handleGithub = (next: GithubWhen) => {
    const needsLabel = next.event === 'issueLabeled' && !next.filters.some((filter) => filter.field === 'label')
    setGithub(needsLabel ? { ...next, filters: [...next.filters, labelFilter(bot)] } : next)
  }

  const handleEnabled = (next: boolean) => {
    setEnabled(next)
    if (trigger) void setTriggerEnabled(bot.id, trigger.id, next)
  }

  const handleDelete = async () => {
    if (trigger && (await deleteTrigger(bot.id, trigger.id))) onClose()
  }

  const handleOpenRun = (threadId: string) => {
    if (showChatOfThread(threadId) === null) void navigate({ to: '/threads/$threadId', params: { threadId } })
  }

  const when: TriggerWhen = whenKind === 'github' ? github : { type: 'schedule', repeat }
  const isDirty =
    trigger !== null &&
    (name !== trigger.name ||
      prompt !== trigger.prompt ||
      access !== trigger.access ||
      overlap !== trigger.overlap ||
      retries !== trigger.retries ||
      JSON.stringify(workIn) !== JSON.stringify(trigger.workIn) ||
      JSON.stringify(when) !== JSON.stringify(trigger.when))
  const isGithub = whenKind === 'github'
  const isWhenReady = isGithub
    ? github.repos.length > 0 &&
      github.filters.every((filter) => filter.value.trim() !== '') &&
      (github.event !== 'issueLabeled' || github.filters.some((filter) => filter.field === 'label'))
    : preview.error === null
  const othersAccess = translate(
    ACCESS_OPTIONS.find((option) => option.id === bot.accessOthersMax)?.label ?? ACCESS_OPTIONS[0].label
  )
  const variables = TRIGGER_VARIABLES[github.event].join(' ')
  const shownName = trigger?.name ?? t`New trigger`
  const botName = bot.name
  const shownRuns = (runs ?? []).slice(0, RUNS_SHOWN)
  return (
    <aside
      aria-label={shownName}
      className='flex h-full w-[min(30rem,50%)] min-w-[22rem] shrink-0 flex-col border-l border-line bg-background'
    >
      <header className='flex h-12 shrink-0 items-center gap-2 border-b border-line px-5'>
        <h2 className='min-w-0 flex-1 truncate text-[14px] font-medium'>{shownName}</h2>
        {trigger?.proposal ? null : (
          <Switch
            checked={enabled}
            aria-label={enabled ? t`Turn off ${shownName}` : t`Turn on ${shownName}`}
            onCheckedChange={handleEnabled}
          />
        )}
        <button type='button' aria-label={t`Close`} onClick={onClose} className='icon-action'>
          <XIcon />
        </button>
      </header>
      <form onSubmit={(event) => void handleSubmit(event)} className='min-h-0 flex-1 overflow-y-auto px-5 pb-5'>
        {trigger?.proposal ? <Proposal bot={bot} trigger={trigger} isDirty={isDirty} onDecline={onClose} /> : null}
        <Row label={t`Name`} htmlFor='trigger-name'>
          <Input
            id='trigger-name'
            value={name}
            placeholder={t`Weekday triage`}
            onChange={(event) => setName(event.target.value)}
            autoComplete='off'
            className='h-8 md:text-[13px]'
          />
        </Row>
        <Row
          label={t`When`}
          hint={
            <Trans>
              Slack and Linear triggers arrive with those channels. Webhooks need a public URL, so they wait for a
              relay.
            </Trans>
          }
        >
          <Segmented<TriggerKind> value={whenKind} options={KIND_OPTIONS} onChange={handleKind} label={t`When`} />
        </Row>
        {isGithub ? (
          <div className='border-t border-line py-3'>
            <GithubFields
              when={github}
              events={GITHUB_EVENTS.map((item) => ({ value: item.id, label: githubEventLabel(item.id, bot.handle) }))}
              suggested={bot.github.repos}
              hint={
                github.event === 'mentioned' ? (
                  <Trans>Only people on Who can ask; other mentions are dropped before the agent sees them.</Trans>
                ) : undefined
              }
              onChange={handleGithub}
            />
          </div>
        ) : (
          <Row label={t`Repeat`} htmlFor='schedule-repeat'>
            <RepeatField value={repeat} preview={preview} onChange={setRepeat} kinds={TRIGGER_REPEAT_KINDS} />
          </Row>
        )}
        <Row
          label={t`Do`}
          htmlFor='trigger-prompt'
          hint={
            isGithub ? (
              <Trans>
                Sent after a line naming the event; these are filled in: <span className='font-mono'>{variables}</span>.
                Titles and text from GitHub follow, marked as outside content.
              </Trans>
            ) : (
              <Trans>Sent as written, after a line naming the trigger and the time it was due.</Trans>
            )
          }
        >
          <Textarea
            id='trigger-prompt'
            value={prompt}
            placeholder={t`Triage the issues opened since yesterday and label them.`}
            onChange={(event) => setPrompt(event.target.value)}
            className='min-h-28 md:text-[13px]'
          />
        </Row>
        <Row
          label={t`Work in`}
          hint={translate(
            WORK_IN_KINDS.find((kind) => kind.id === workIn.type)?.description ?? WORK_IN_KINDS[0].description
          )}
        >
          <Select value={workInValue(workIn)} onValueChange={(value) => setWorkIn(parseWorkIn(value))}>
            <SelectTrigger aria-label={t`Work in`} className='w-full text-[13px]'>
              <SelectValue />
            </SelectTrigger>
            <SelectContent position='popper' align='start'>
              <SelectGroup>
                <SelectItem value='chat' className='text-[13px]'>
                  <Trans>{botName}’s chat</Trans>
                </SelectItem>
                {bot.projects.flatMap((project) => {
                  const projectName = project.name
                  return [
                    <SelectItem key={`w-${project.id}`} value={`worktree:${project.id}`} className='text-[13px]'>
                      <Trans>A new worktree of {projectName}</Trans>
                    </SelectItem>,
                    <SelectItem key={`c-${project.id}`} value={`checkout:${project.id}`} className='text-[13px]'>
                      <Trans>{projectName}’s current checkout</Trans>
                    </SelectItem>
                  ]
                })}
              </SelectGroup>
            </SelectContent>
          </Select>
        </Row>
        <Row
          label={t`Access`}
          hint={
            isGithub ? (
              <Trans>
                The most it runs with. Your own pushes, pull requests and releases get all of it, your comments only
                Supervised, and events from others at most {othersAccess}. Approvals go to Home and your Inbox.
              </Trans>
            ) : (
              <Trans>Each run gets the lower of this and the bot’s access. Approvals go to Home and your Inbox.</Trans>
            )
          }
        >
          <div className='w-fit rounded-[3px] border border-line'>
            <AccessPicker value={access} onChange={setAccess} />
          </div>
        </Row>
        <Row
          label={t`If the last run is still going`}
          hint={
            overlap === 'parallel' && workIn.type !== 'worktree' ? (
              <span className='text-warn'>
                <Trans>Side by side needs a new worktree per run; without one it waits.</Trans>
              </span>
            ) : overlap === 'wait' ? (
              <Trans>
                One waits at most for a schedule, and up to 20 for events. A run that waits for your approval longer
                than 10 minutes holds nothing up.
              </Trans>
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
            onChange={setOverlap}
            className='w-56'
          />
        </Row>
        <Row label={t`If it fails`} hint={<Trans>Again after 1, 5 and 15 minutes, in the same run.</Trans>}>
          <OptionSelect
            label={t`If it fails`}
            value={String(retries)}
            options={Array.from({ length: MAX_RETRIES + 1 }, (_, count) => ({
              value: String(count),
              label:
                count === 0 ? t`Do not try again` : plural(count, { one: 'Try # more time', other: 'Try # more times' })
            }))}
            onChange={(value) => setRetries(Number(value))}
            className='w-56'
          />
        </Row>
        <div className='flex items-center gap-2 border-t border-line pt-4'>
          {trigger ? (
            <Button type='button' variant='destructive' onClick={() => setIsConfirmingDelete(true)}>
              <Trans>Delete</Trans>
            </Button>
          ) : null}
          <span className='flex-1' />
          {trigger ? (
            <Button
              type='button'
              variant='secondary'
              disabled={isDirty}
              title={
                isDirty
                  ? t`Save first; Test runs the saved trigger.`
                  : isGithub
                    ? t`Run it once now with the newest matching event, or with marked samples`
                    : t`Run it once now`
              }
              onClick={() => void testTrigger(bot, trigger)}
            >
              <PlayIcon data-icon='inline-start' />
              <Trans>Test</Trans>
            </Button>
          ) : null}
          <Button type='submit' disabled={isSaving || name.trim() === '' || prompt.trim() === '' || !isWhenReady}>
            {trigger ? <Trans>Save</Trans> : <Trans>Create trigger</Trans>}
          </Button>
        </div>
        {trigger ? (
          <section className='mt-6 flex flex-col gap-1'>
            <h3 className='label'>
              <Trans>Runs</Trans>
            </h3>
            {shownRuns.length === 0 ? (
              <p className='text-[12.5px] text-muted-foreground'>
                <Trans>No runs yet. Each run shows here and in Home.</Trans>
              </p>
            ) : (
              <ul className='flex flex-col'>
                {shownRuns.map((run) => (
                  <RunRow key={run.id} run={run} now={now} onOpen={handleOpenRun} />
                ))}
              </ul>
            )}
          </section>
        ) : null}
      </form>
      <AlertDialog open={isConfirmingDelete} onOpenChange={setIsConfirmingDelete}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              <Trans>Delete {shownName}?</Trans>
            </AlertDialogTitle>
            <AlertDialogDescription>
              <Trans>It stops firing and its run history goes. Threads it started stay.</Trans>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>
              <Trans>Cancel</Trans>
            </AlertDialogCancel>
            <AlertDialogAction variant='destructive' onClick={() => void handleDelete()}>
              <Trans>Delete</Trans>
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </aside>
  )
}

type ProposalProps = { bot: Bot; trigger: Trigger; isDirty: boolean; onDecline: () => void }

const Proposal = ({ bot, trigger, isDirty, onDecline }: ProposalProps) => {
  const { t } = useLingui()
  const translate = useTranslate()

  const handleDecline = async () => {
    if (await deleteTrigger(bot.id, trigger.id)) onDecline()
  }

  const { proposal } = trigger
  if (!proposal) return null
  const { by } = proposal
  const cap = translate(ACCESS_OPTIONS.find((option) => option.id === proposal.cap)?.label ?? ACCESS_OPTIONS[0].label)
  return (
    <div className='my-3 flex flex-col gap-2.5 rounded-[3px] border border-line bg-panel px-4 py-3'>
      <p className='flex items-start gap-2 text-[13px]'>
        <ShieldIcon aria-hidden className='mt-0.5 size-4 shrink-0 text-warn' />
        <Trans>
          {by} asked for this trigger, not you. It never fires before you approve it, and gets at most {cap}.
        </Trans>
      </p>
      <div className='flex justify-end gap-1.5'>
        <Button type='button' size='sm' variant='secondary' onClick={() => void handleDecline()}>
          <Trans>Decline</Trans>
        </Button>
        <Button
          type='button'
          size='sm'
          disabled={isDirty}
          title={isDirty ? t`Save your changes first` : undefined}
          onClick={() => void approveTrigger(bot.id, trigger.id)}
        >
          <Trans>Approve</Trans>
        </Button>
      </div>
    </div>
  )
}

type RunRowProps = { run: TriggerRun; now: number; onOpen: (threadId: string) => void }

const RunRow = ({ run, now, onOpen }: RunRowProps) => {
  const { threadId } = run
  const cost = run.costUsd === null ? null : formatCost(run.costUsd)
  // The label of a skipped run gives its reason already.
  const reason = run.status === 'skipped' ? null : run.reason
  const facts = [run.detail, reason, cost].filter((fact) => fact !== null).join(' · ')
  return (
    <li className='flex flex-col justify-center gap-0.5 border-b border-line py-1.5 text-[12.5px]'>
      <div className='flex items-center gap-2.5'>
        <StatusRing state={runRing(run, run.isStuck)} className='size-3 shrink-0' />
        {threadId === null ? (
          <span className='min-w-0 flex-1 truncate'>{formatWhen(run.startedAt, now)}</span>
        ) : (
          <button
            type='button'
            onClick={() => onOpen(threadId)}
            className='min-w-0 flex-1 truncate text-left focus-ring hover:underline'
          >
            {formatWhen(run.startedAt, now)}
          </button>
        )}
        <span className='shrink-0 truncate text-muted-foreground'>
          {run.kind === 'test' ? (
            <>
              <Trans>Test</Trans> ·{' '}
            </>
          ) : null}
          {runStatusLabel(run, run.isStuck)}
          {run.late ? <Trans>, ran late</Trans> : null}
        </span>
      </div>
      {facts === '' ? null : (
        <p className='truncate pl-[22px] text-[11.5px] text-muted-foreground' title={facts}>
          {facts}
        </p>
      )}
    </li>
  )
}

type RowProps = { label: string; htmlFor?: string; hint?: ReactNode; children?: ReactNode }

const Row = ({ label, htmlFor, hint, children }: RowProps) => (
  <div className='flex flex-col gap-1.5 border-t border-line py-3 first:border-t-0'>
    <label htmlFor={htmlFor} className='text-[12.5px] text-fg2'>
      {label}
    </label>
    {children}
    {hint ? <p className='text-[12px] text-muted-foreground'>{hint}</p> : null}
  </div>
)
