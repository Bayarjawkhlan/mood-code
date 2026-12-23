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
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { AccessPicker } from '@/features/composer/components/access-picker'
import { RepeatField } from '@/features/schedules/components/repeat-field'
import { formatWhen, runRing, runStatusLabel } from '@/features/schedules/labels'
import { useRepeatPreview } from '@/features/schedules/utils'
import { ACCESS_OPTIONS } from '@/features/settings/constants'
import { useWorkspace } from '@/features/workspace/store'
import { useDateFormat } from '@/lib/dates'
import { useTranslate } from '@/lib/i18n'
import type { Access, Bot, GithubEvent, Repeat, Trigger, TriggerWhen, WorkIn } from '@/lib/ipc'
import { PlayIcon, XIcon } from 'lucide-react'
import {
  ENABLED_TRIGGER_KINDS,
  GITHUB_EVENTS,
  TRIGGER_KINDS,
  TRIGGER_REPEAT_KINDS,
  TRIGGER_VARIABLES,
  WORK_IN_KINDS
} from '../constants'
import { useBots } from '../store'
import type { TriggerKind, WorkInKind } from '../types'
import { deleteTrigger, githubEventLabel, runTriggerNow, saveTrigger, setTriggerEnabled } from '../utils'
import { chatOf, defaultTriggerLabel, repoFromInput } from '../views'

const RUNS_SHOWN = 10

const DEFAULT_REPEAT: Repeat = { type: 'weekdays', hour: 9, minute: 0 }

const KIND_OPTIONS = TRIGGER_KINDS.map((kind) => ({ ...kind, disabled: !ENABLED_TRIGGER_KINDS.includes(kind.id) }))

type BotEvent = (typeof GITHUB_EVENTS)[number]['id']

const BRANCH_EVENTS: ReadonlyArray<GithubEvent> = ['ciFailed', 'pullRequestOpened']

const workInValue = (workIn: WorkIn) => (workIn.type === 'chat' ? 'chat' : `${workIn.type}:${workIn.projectId}`)

const parseWorkIn = (value: string): WorkIn => {
  const [type, projectId] = value.split(':') as [WorkInKind, string | undefined]
  if (type === 'chat' || projectId === undefined) return { type: 'chat' }
  return { type, projectId }
}

type TriggerEditorProps = {
  bot: Bot
  trigger: Trigger | null
  now: number
  onClose: () => void
  onCreated: (triggerId: string) => void
}

export const TriggerEditor = ({ bot, trigger, now, onClose, onCreated }: TriggerEditorProps) => {
  const { t } = useLingui()
  const translate = useTranslate()
  const navigate = useNavigate()
  useDateFormat()

  const runs = useBots((state) => (trigger ? state.runs[trigger.id] : undefined))
  const setSection = useBots((state) => state.setSection)
  const chatId = useWorkspace((state) => chatOf(state.threads, bot.id)?.id ?? null)

  const github = trigger?.when.type === 'github' ? trigger.when : null

  const [name, setName] = useState(trigger?.name ?? '')
  const [whenKind, setWhenKind] = useState<TriggerKind>(trigger?.when.type ?? 'schedule')
  const [repeat, setRepeat] = useState<Repeat>(trigger?.when.type === 'schedule' ? trigger.when.repeat : DEFAULT_REPEAT)
  const [githubEvent, setGithubEvent] = useState<BotEvent>(
    GITHUB_EVENTS.find((item) => item.id === github?.event)?.id ?? 'ciFailed'
  )
  const [repos, setRepos] = useState<Array<string>>(github?.repos ?? bot.github.repos)
  const [repoInput, setRepoInput] = useState('')
  const [branch, setBranch] = useState(github?.branch ?? '')
  const [label, setLabel] = useState(github?.label ?? defaultTriggerLabel(bot.handle))
  const [prompt, setPrompt] = useState(trigger?.prompt ?? '')
  const [workIn, setWorkIn] = useState<WorkIn>(trigger?.workIn ?? { type: 'chat' })
  const [access, setAccess] = useState<Access>(trigger?.access ?? bot.accessOwner)
  const [enabled, setEnabled] = useState(trigger?.enabled ?? true)
  const [isSaving, setIsSaving] = useState(false)
  const [isConfirmingDelete, setIsConfirmingDelete] = useState(false)
  const preview = useRepeatPreview(repeat)

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault()
    if (isSaving) return
    setIsSaving(true)
    const saved = await saveTrigger(bot.id, trigger?.id ?? null, {
      name,
      when,
      prompt,
      workIn,
      access,
      enabled
    })
    setIsSaving(false)
    if (saved && !trigger) onCreated(saved.id)
  }

  const handleKind = (next: TriggerKind) => {
    setWhenKind(next)
    if (!trigger) setAccess(next === 'github' ? 'supervised' : bot.accessOwner)
  }

  const handleAddRepo = () => {
    const repo = repoFromInput(repoInput)
    if (repo === null) return
    if (!repos.some((known) => known.toLowerCase() === repo.toLowerCase())) setRepos([...repos, repo])
    setRepoInput('')
  }

  const handleEnabled = (next: boolean) => {
    setEnabled(next)
    if (trigger) void setTriggerEnabled(bot.id, trigger.id, next)
  }

  const handleDelete = async () => {
    if (trigger && (await deleteTrigger(bot.id, trigger.id))) onClose()
  }

  const handleOpenRun = (threadId: string) => {
    if (threadId === chatId) setSection(bot.id, 'chat')
    else void navigate({ to: '/threads/$threadId', params: { threadId } })
  }

  const when: TriggerWhen =
    whenKind === 'github'
      ? {
          type: 'github',
          event: githubEvent,
          repos,
          branch: BRANCH_EVENTS.includes(githubEvent) && branch.trim() !== '' ? branch.trim() : null,
          label: githubEvent === 'issueLabeled' ? label.trim() : null
        }
      : { type: 'schedule', repeat }
  const isDirty =
    trigger !== null &&
    (name !== trigger.name ||
      prompt !== trigger.prompt ||
      access !== trigger.access ||
      JSON.stringify(workIn) !== JSON.stringify(trigger.workIn) ||
      JSON.stringify(when) !== JSON.stringify(trigger.when))
  const isGithub = whenKind === 'github'
  const isWorker = workIn.type !== 'chat'
  const isWhenReady = isGithub
    ? repos.length > 0 && (githubEvent !== 'issueLabeled' || label.trim() !== '')
    : preview.error === null
  const othersAccess = translate(
    ACCESS_OPTIONS.find((option) => option.id === bot.accessOthersMax)?.label ?? ACCESS_OPTIONS[0].label
  )
  const variables = TRIGGER_VARIABLES[githubEvent].join(' ')
  const ownerAccess = translate(
    ACCESS_OPTIONS.find((option) => option.id === bot.accessOwner)?.label ?? ACCESS_OPTIONS[0].label
  )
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
        <Switch
          checked={enabled}
          aria-label={enabled ? t`Turn off ${shownName}` : t`Turn on ${shownName}`}
          onCheckedChange={handleEnabled}
        />
        <button type='button' aria-label={t`Close`} onClick={onClose} className='icon-action'>
          <XIcon />
        </button>
      </header>
      <form onSubmit={(event) => void handleSubmit(event)} className='min-h-0 flex-1 overflow-y-auto px-5 pb-5'>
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
          <>
            <Row label={t`Event`}>
              <RadioGroup
                value={githubEvent}
                onValueChange={(value) => setGithubEvent(value as BotEvent)}
                aria-label={t`Event`}
                className='grid grid-cols-2 gap-x-4 gap-y-2'
              >
                {GITHUB_EVENTS.map((item) => (
                  <label key={item.id} className='flex items-center gap-2 text-[13px]'>
                    <RadioGroupItem value={item.id} />
                    {item.id === 'mentioned'
                      ? githubEventLabel(
                          { type: 'github', event: item.id, repos, branch: null, label: null },
                          bot.handle
                        )
                      : translate(item.label)}
                  </label>
                ))}
              </RadioGroup>
            </Row>
            <Row
              label={t`Repositories`}
              hint={
                githubEvent === 'reviewRequested' ? (
                  <Trans>Fires when someone asks you, the gh account, for a review.</Trans>
                ) : githubEvent === 'mentioned' ? (
                  <Trans>Only people on Who can ask; other mentions are dropped before the agent sees them.</Trans>
                ) : (
                  <Trans>Checked every minute with gh while this Mac is awake.</Trans>
                )
              }
            >
              <div className='flex flex-wrap items-center gap-1.5'>
                {repos.map((repo) => (
                  <span
                    key={repo}
                    className='flex items-center gap-1 rounded-[3px] border border-line2 py-0.5 pr-0.5 pl-1.5 font-mono text-[11.5px] text-fg2'
                  >
                    {repo}
                    <button
                      type='button'
                      aria-label={t`Remove ${repo}`}
                      onClick={() => setRepos(repos.filter((item) => item !== repo))}
                      className='icon-action size-4 [&_svg]:size-3'
                    >
                      <XIcon />
                    </button>
                  </span>
                ))}
                <Input
                  value={repoInput}
                  onChange={(change) => setRepoInput(change.target.value)}
                  onKeyDown={(key) => {
                    if (key.key !== 'Enter') return
                    key.preventDefault()
                    handleAddRepo()
                  }}
                  placeholder={t`owner/name`}
                  aria-label={t`Repository to watch`}
                  autoComplete='off'
                  spellCheck={false}
                  className='h-7 w-40 font-mono md:text-[12px]'
                />
                <Button
                  type='button'
                  size='sm'
                  variant='secondary'
                  disabled={repoFromInput(repoInput) === null}
                  onClick={handleAddRepo}
                >
                  <Trans>Add</Trans>
                </Button>
              </div>
            </Row>
            {BRANCH_EVENTS.includes(githubEvent) ? (
              <Row
                label={t`Branch`}
                htmlFor='trigger-branch'
                hint={
                  githubEvent === 'ciFailed' ? (
                    <Trans>The branch the failed run was on. Empty means any branch.</Trans>
                  ) : (
                    <Trans>The branch the pull request goes into. Empty means any branch.</Trans>
                  )
                }
              >
                <Input
                  id='trigger-branch'
                  value={branch}
                  onChange={(change) => setBranch(change.target.value)}
                  placeholder='main'
                  autoComplete='off'
                  spellCheck={false}
                  className='h-8 w-48 font-mono md:text-[12.5px]'
                />
              </Row>
            ) : null}
            {githubEvent === 'issueLabeled' ? (
              <Row
                label={t`Label`}
                htmlFor='trigger-label'
                hint={<Trans>Only people who can triage the repository can add labels.</Trans>}
              >
                <Input
                  id='trigger-label'
                  value={label}
                  onChange={(change) => setLabel(change.target.value)}
                  autoComplete='off'
                  spellCheck={false}
                  className='h-8 w-48 font-mono md:text-[12.5px]'
                />
              </Row>
            ) : null}
          </>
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
                The most it runs with. An event caused by someone not on Who can ask gets at most {othersAccess}.
                Approvals go to Home and your Inbox.
              </Trans>
            ) : isWorker ? (
              <Trans>
                The worker gets the lower of this and your access ({ownerAccess}). Approvals go to Home and your Inbox.
              </Trans>
            ) : (
              <Trans>The chat runs with your access ({ownerAccess}). Approvals go to Home and your Inbox.</Trans>
            )
          }
        >
          {isWorker || isGithub ? (
            <div className='w-fit rounded-[3px] border border-line'>
              <AccessPicker value={access} onChange={setAccess} />
            </div>
          ) : null}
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
              title={isDirty ? t`Save first; Test runs the saved trigger.` : t`Run it once now`}
              onClick={() => runTriggerNow(bot.id, trigger.id)}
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
                {shownRuns.map((run) => {
                  const threadId = run.threadId
                  return (
                    <li key={run.id} className='flex h-8 items-center gap-2.5 border-b border-line text-[12.5px]'>
                      <StatusRing state={runRing(run, false)} className='size-3 shrink-0' />
                      {threadId === null ? (
                        <span className='min-w-0 flex-1 truncate'>{formatWhen(run.startedAt, now)}</span>
                      ) : (
                        <button
                          type='button'
                          onClick={() => handleOpenRun(threadId)}
                          className='min-w-0 flex-1 truncate text-left focus-ring hover:underline'
                        >
                          {formatWhen(run.startedAt, now)}
                        </button>
                      )}
                      <span className='shrink-0 truncate text-muted-foreground'>
                        {runStatusLabel(run, false)}
                        {run.late ? <Trans>, ran late</Trans> : null}
                      </span>
                    </li>
                  )
                })}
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
