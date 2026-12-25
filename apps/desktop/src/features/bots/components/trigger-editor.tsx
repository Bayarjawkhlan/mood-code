import { plural } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import type { FormEvent, ReactNode } from 'react'
import { useEffect, useState } from 'react'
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
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { formatCost } from '@/features/threads/tool-runs'
import { useDateFormat } from '@/lib/dates'
import { useTranslate } from '@/lib/i18n'
import { ipc } from '@/lib/ipc'
import type { Bot, StarterTrigger, Trigger, WorkIn } from '@/lib/ipc'
import { cn } from '@/lib/utils'
import { ArrowLeftIcon, PlayIcon, ShieldIcon, XIcon } from 'lucide-react'
import {
  ENABLED_TRIGGER_KINDS,
  GITHUB_EVENTS,
  SERVICE_VARIABLES,
  TRIGGER_KINDS,
  TRIGGER_REPEAT_KINDS,
  TRIGGER_VARIABLES,
  WORK_IN_KINDS
} from '../constants'
import { useBots } from '../store'
import {
  defaultsFor,
  draftOfForm,
  isSameForm,
  mayOpenPullRequests,
  pinnedRepository,
  triggerForm,
  withLabel
} from '../trigger-form'
import { testTrigger } from '../trigger-runs'
import type { TriggerForm, TriggerKind, TriggerRun, WorkInKind } from '../types'
import {
  approveTrigger,
  createTrigger,
  deleteTrigger,
  githubEventLabel,
  setTriggerEnabled,
  showChatOfThread,
  updateTrigger
} from '../utils'
import { DiscardDialog } from './discard-dialog'
import { LinearFields, SlackFields } from './service-fields'
import { Unsaved } from './unsaved'

const RUNS_SHOWN = 10

const KIND_OPTIONS = TRIGGER_KINDS.map((kind) => ({ ...kind, disabled: !ENABLED_TRIGGER_KINDS.includes(kind.id) }))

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
  draftKey: string
  isAlone: boolean
  now: number
  onClose: () => void
  onCreated: (triggerId: string) => void
}

type Found = {
  projectId: string
  repository: string | null
  problem: string | null
}

const useRepository = (botId: string, projectId: string | null) => {
  const [found, setFound] = useState<Found | null>(null)

  useEffect(() => {
    if (projectId === null) return
    let isCurrent = true
    const show = (repository: string | null, problem: string | null) => {
      if (isCurrent) setFound({ projectId, repository, problem })
    }
    ipc.botsPullRequestRepo(botId, projectId).then(
      (repository) => show(repository, null),
      (error: unknown) => show(null, error instanceof Error ? error.message : String(error))
    )
    return () => {
      isCurrent = false
    }
  }, [botId, projectId])

  return found !== null && found.projectId === projectId ? found : null
}

export const TriggerEditor = ({
  bot,
  trigger,
  starter,
  draftKey,
  isAlone,
  now,
  onClose,
  onCreated
}: TriggerEditorProps) => {
  const { t } = useLingui()
  const translate = useTranslate()
  const navigate = useNavigate()
  useDateFormat()

  const runs = useBots((state) => (trigger ? state.runs[trigger.id] : undefined))
  const draft = useBots((state) => state.triggerDrafts[bot.id]?.[draftKey])
  const setTriggerDraft = useBots((state) => state.setTriggerDraft)

  const [isSaving, setIsSaving] = useState(false)
  const [isDiscarding, setIsDiscarding] = useState(false)
  const [isConfirmingDelete, setIsConfirmingDelete] = useState(false)

  const saved = triggerForm(bot, trigger, starter)
  const form = { ...saved, ...draft }
  const { name, whenKind, repeat, github, linear, slack, prompt, workIn, access, overlap, retries } = form
  const enabled = trigger?.enabled ?? form.enabled
  const preview = useRepeatPreview(repeat)

  const mayOpen = mayOpenPullRequests(bot, form)
  const opensPullRequests = form.opensPullRequests && mayOpen
  const pinned = pinnedRepository(trigger, form)
  const found = useRepository(
    bot.id,
    mayOpen && pinned === null && workIn.type === 'worktree' ? workIn.projectId : null
  )
  const repository = pinned ?? found?.repository ?? null

  // A new trigger keeps all of its fields, because what it started from can go away.
  const change = (patch: Partial<TriggerForm>) => {
    const next = trigger ? { ...draft, ...patch } : { ...form, ...patch }
    setTriggerDraft(bot.id, draftKey, isSameForm({ ...saved, ...next }, saved) ? null : next)
  }

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault()
    if (isSaving) return
    setIsSaving(true)
    const fields = draftOfForm({ ...form, enabled }, repository)
    const done = trigger
      ? await updateTrigger(bot.id, trigger.id, fields)
      : await createTrigger(bot.id, fields, starter)
    setIsSaving(false)
    if (!done) return
    // Edits made while it was being saved stay.
    if (!trigger || useBots.getState().triggerDrafts[bot.id]?.[draftKey] === draft)
      setTriggerDraft(bot.id, draftKey, null)
    if (!trigger) onCreated(done.id)
  }

  const handleKind = (next: TriggerKind) => {
    if (next === 'webhook') return
    change({ whenKind: next, ...(!trigger && defaultsFor(next, bot)) })
  }

  const handleEnabled = (next: boolean) => {
    if (trigger) void setTriggerEnabled(bot.id, trigger.id, next)
    else change({ enabled: next })
  }

  const handleDelete = async () => {
    if (trigger && (await deleteTrigger(bot.id, trigger.id))) onClose()
  }

  const handleOpenRun = (threadId: string) => {
    if (showChatOfThread(threadId) === null) void navigate({ to: '/threads/$threadId', params: { threadId } })
  }

  const isDirty = draft !== undefined
  const isGithub = whenKind === 'github'
  const isEvent = whenKind !== 'schedule'
  const isWhenReady = (() => {
    switch (whenKind) {
      case 'schedule':
        return preview.error === null
      case 'github':
        return (
          github.repos.length > 0 &&
          github.filters.every((filter) => filter.value.trim() !== '') &&
          (github.event !== 'issueLabeled' || github.filters.some((filter) => filter.field === 'label'))
        )
      case 'linear':
        return linear.teams.length > 0 && (linear.event === 'mentioned' || (linear.label ?? '').trim() !== '')
      case 'slack':
        return slack.channels.length > 0
    }
  })()
  const othersAccess = translate(
    ACCESS_OPTIONS.find((option) => option.id === bot.accessOthersMax)?.label ?? ACCESS_OPTIONS[0].label
  )
  const variables = (
    whenKind === 'linear' || whenKind === 'slack' ? SERVICE_VARIABLES[whenKind] : TRIGGER_VARIABLES[github.event]
  ).join(' ')
  const shownName = trigger?.name ?? t`New trigger`
  const botName = bot.name
  const shownRuns = (runs ?? []).slice(0, RUNS_SHOWN)
  return (
    <aside
      aria-label={shownName}
      className={cn(
        'flex h-full shrink-0 flex-col bg-background',
        isAlone ? 'w-full' : 'w-[min(30rem,50%)] min-w-88 border-l border-line'
      )}
    >
      <header className='flex h-12 shrink-0 items-center gap-2 border-b border-line px-5'>
        {isAlone ? (
          <IconTooltip label={t`All triggers`}>
            <button type='button' aria-label={t`All triggers`} onClick={onClose} className='-ml-2 icon-action'>
              <ArrowLeftIcon />
            </button>
          </IconTooltip>
        ) : null}
        <h2 className='min-w-0 flex-1 truncate text-[14px] font-medium'>{shownName}</h2>
        {isDirty ? <Unsaved /> : null}
        {trigger?.proposal ? null : (
          <Switch
            checked={enabled}
            aria-label={enabled ? t`Turn off ${shownName}` : t`Turn on ${shownName}`}
            onCheckedChange={handleEnabled}
          />
        )}
        {isAlone ? null : (
          <button type='button' aria-label={t`Close`} onClick={onClose} className='icon-action'>
            <XIcon />
          </button>
        )}
      </header>
      <form onSubmit={(event) => void handleSubmit(event)} className='min-h-0 flex-1 overflow-y-auto px-5 pb-5'>
        {trigger?.proposal ? <Proposal bot={bot} trigger={trigger} isDirty={isDirty} onDecline={onClose} /> : null}
        <Row label={t`Name`} htmlFor='trigger-name'>
          <Input
            id='trigger-name'
            value={name}
            placeholder={t`Weekday triage`}
            onChange={(event) => change({ name: event.target.value })}
            autoComplete='off'
            className='h-8 md:text-[13px]'
          />
        </Row>
        <Row label={t`When`} hint={<Trans>Webhooks need a public URL, so they wait for a relay.</Trans>}>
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
              onChange={(next) => change({ github: withLabel(bot, next) })}
            />
          </div>
        ) : whenKind === 'linear' || whenKind === 'slack' ? (
          <div className='border-t border-line py-3'>
            {whenKind === 'linear' ? (
              <LinearFields bot={bot} when={linear} onChange={(next) => change({ linear: next })} />
            ) : (
              <SlackFields bot={bot} when={slack} onChange={(next) => change({ slack: next })} />
            )}
          </div>
        ) : (
          <Row label={t`Repeat`} htmlFor='schedule-repeat'>
            <RepeatField
              value={repeat}
              preview={preview}
              onChange={(next) => change({ repeat: next })}
              kinds={TRIGGER_REPEAT_KINDS}
            />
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
            ) : isEvent ? (
              <Trans>
                Sent after a line naming the event; these are filled in: <span className='font-mono'>{variables}</span>.
                The issue or message follows, marked as outside content.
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
            onChange={(event) => change({ prompt: event.target.value })}
            className='min-h-28 md:text-[13px]'
          />
        </Row>
        <Row
          label={t`Work in`}
          hint={translate(
            WORK_IN_KINDS.find((kind) => kind.id === workIn.type)?.description ?? WORK_IN_KINDS[0].description
          )}
        >
          <Select value={workInValue(workIn)} onValueChange={(value) => change({ workIn: parseWorkIn(value) })}>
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
                      <Trans>{projectName}’s main folder</Trans>
                    </SelectItem>
                  ]
                })}
              </SelectGroup>
            </SelectContent>
          </Select>
        </Row>
        <Row
          label={t`Open a draft pull request`}
          hint={
            !bot.commitsWork ? (
              <Trans>{botName} leaves its changes uncommitted. Turn on Commits its work in its settings first.</Trans>
            ) : workIn.type !== 'worktree' ? (
              <Trans>Needs a new worktree for each run.</Trans>
            ) : (
              <span className='flex flex-col gap-1.5'>
                {repository !== null ? (
                  <span>
                    <Trans>
                      After a run that changed files, Mood Code puts them into one commit on a new branch in{' '}
                      <span className='font-mono text-foreground'>{repository}</span> and opens a draft there. Nothing
                      is merged.
                    </Trans>
                  </span>
                ) : found?.problem ? (
                  <span className='text-warn'>{found.problem}</span>
                ) : (
                  <span>
                    <Trans>Looking for the project’s repository…</Trans>
                  </span>
                )}
                <span>
                  <Trans>GitHub can run the changed code, for example its tests, as soon as the draft is open.</Trans>
                </span>
                <span>
                  <Trans>
                    {botName} can put local work you have not pushed, such as another branch, into its changes.
                  </Trans>
                </span>
                <span>
                  {access === 'auto' || access === 'full' ? (
                    <Trans>
                      Mood Code tells {botName} not to push and blocks the usual ways, but with this access it could
                      still find one.
                    </Trans>
                  ) : (
                    <Trans>{botName} itself does not push, unless you approve a command that does.</Trans>
                  )}
                </span>
              </span>
            )
          }
        >
          <Switch
            checked={opensPullRequests}
            disabled={!mayOpen || (repository === null && !opensPullRequests)}
            aria-label={t`Open a draft pull request`}
            onCheckedChange={(next) => change({ opensPullRequests: next })}
          />
        </Row>
        <Row
          label={t`Access`}
          hint={
            isGithub ? (
              <Trans>
                The most it runs with. Your own pushes, pull requests and releases get all of it, your comments only
                Supervised, and events from others at most {othersAccess}. Approvals go to Home and your Inbox.
              </Trans>
            ) : isEvent ? (
              <Trans>
                The most it runs with. Each run gets the lowest of this, what the person may use, and {othersAccess},
                the most others get. Approvals go to Home and your Inbox.
              </Trans>
            ) : (
              <Trans>Each run gets the lower of this and the bot’s access. Approvals go to Home and your Inbox.</Trans>
            )
          }
        >
          <div className='w-fit rounded-[3px] border border-line'>
            <AccessPicker value={access} onChange={(next) => change({ access: next })} />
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
            onChange={(next) => change({ overlap: next })}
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
            onChange={(value) => change({ retries: Number(value) })}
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
          {isDirty ? (
            <Button type='button' variant='ghost' onClick={() => setIsDiscarding(true)}>
              <Trans>Discard</Trans>
            </Button>
          ) : null}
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
          <Button
            type='submit'
            disabled={
              isSaving ||
              (trigger !== null && !isDirty) ||
              name.trim() === '' ||
              prompt.trim() === '' ||
              !isWhenReady ||
              (opensPullRequests && repository === null)
            }
          >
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
      {isDiscarding ? (
        <DiscardDialog
          name={shownName}
          onDiscard={() => setTriggerDraft(bot.id, draftKey, null)}
          onClose={() => setIsDiscarding(false)}
        />
      ) : null}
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
