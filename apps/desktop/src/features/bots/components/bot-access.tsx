import { plural } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { openUrl } from '@tauri-apps/plugin-opener'
import type { FormEvent, ReactNode } from 'react'
import { useEffect, useState } from 'react'
import { AccessNotches } from '@/components/access-notches'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { connectionOf, useConnections } from '@/features/connections/store'
import { useProviders } from '@/features/models/store'
import { RulesList } from '@/features/schedules/components/rules-list'
import { ACCESS_OPTIONS } from '@/features/settings/constants'
import { formatClock, timeAgo, useDateFormat } from '@/lib/dates'
import { useTranslate } from '@/lib/i18n'
import { ipc } from '@/lib/ipc'
import type { Access, AccessDraft, Asker, Bot, BotActivity, ChannelStatus, Person } from '@/lib/ipc'
import { cn } from '@/lib/utils'
import { RefreshCwIcon, ShieldIcon, XIcon } from 'lucide-react'
import { ACTIVITY_SHOWN, AT_ONCE_OPTIONS, DIRECT_PER_HOUR, GITHUB_POLL_SECONDS } from '../constants'
import { useBots } from '../store'
import { checkGithubNow, saveAccess } from '../utils'
import { isGithubLogin, mentionText, repoFromInput, ruleOwner } from '../views'
import { ChannelRow } from './channel-row'
import type { Dot } from './channel-row'
import { AddPerson, ServiceChannel } from './service-channels'
import { SourceTag } from './source-tag'

const accessLevel = (access: Access) =>
  Math.max(
    0,
    ACCESS_OPTIONS.findIndex((option) => option.id === access)
  )

export const BotAccess = ({ bot, now }: { bot: Bot; now: number }) => {
  const { t } = useLingui()
  const translate = useTranslate()
  useDateFormat()

  const status = useBots((state) => state.github[bot.id] ?? null)
  const waiting = useBots((state) => state.waiting.filter((request) => request.botId === bot.id).length)

  const hasLinear = useConnections((state) => connectionOf(state.statuses, 'linear') !== null)

  const kind = useProviders((state) => state.instances.find((instance) => instance.id === bot.instanceId)?.kind)
  const kindInfo = useProviders((state) => state.kinds.find((info) => info.kind === kind))

  const [activity, setActivity] = useState<Array<BotActivity>>([])
  const [repoInput, setRepoInput] = useState('')
  const [loginInput, setLoginInput] = useState('')

  useEffect(() => {
    let cancelled = false
    const load = () =>
      ipc
        .botsActivity(bot.id)
        .then((entries) => {
          if (!cancelled) setActivity(entries)
        })
        .catch((error: unknown) => console.error('Could not read the bot activity', error))
    void load()
    const stop = ipc.onBotsGithubChanged(() => void load())
    return () => {
      cancelled = true
      void stop.then((unlisten) => unlisten())
    }
  }, [bot.id])

  const save = (patch: Partial<AccessDraft>) =>
    saveAccess(bot.id, {
      askers: bot.askers,
      people: bot.people,
      github: bot.github,
      openReads: bot.openReads,
      ...patch
    })

  const handleAddRepo = async (event: FormEvent) => {
    event.preventDefault()
    const repo = repoFromInput(repoInput)
    if (repo === null || isAdded) return
    if (await save({ github: { ...bot.github, repos: [...bot.github.repos, repo] } })) setRepoInput('')
  }

  const handleRemoveRepo = (repo: string) =>
    void save({ github: { ...bot.github, repos: bot.github.repos.filter((item) => item !== repo) } })

  const handleGithubOn = (enabled: boolean) => void save({ github: { ...bot.github, enabled } })

  const handleAddAsker = async (event: FormEvent) => {
    event.preventDefault()
    const login = loginInput.trim().replace(/^@/, '')
    if (!isGithubLogin(login)) return
    const asker: Asker = { login, channels: ['github'], maxAccess: bot.accessOthersMax, canAskFor: '' }
    if (await save({ askers: [...bot.askers, asker] })) setLoginInput('')
  }

  const handleAsker = (login: string, patch: Partial<Asker>) =>
    void save({ askers: bot.askers.map((asker) => (asker.login === login ? { ...asker, ...patch } : asker)) })

  const handleRemoveAsker = (login: string) =>
    void save({ askers: bot.askers.filter((asker) => asker.login !== login) })

  const isPerson = (one: Person, other: Person) => one.service === other.service && one.id === other.id

  const handlePerson = (person: Person, patch: Partial<Person>) =>
    void save({ people: bot.people.map((other) => (isPerson(person, other) ? { ...other, ...patch } : other)) })

  const handleRemovePerson = (person: Person) =>
    void save({ people: bot.people.filter((other) => !isPerson(person, other)) })

  const handleAddPerson = (person: Person) => void save({ people: [...bot.people, person] })

  const name = bot.name
  const mention = mentionText(bot.handle)
  const repoDraft = repoFromInput(repoInput)
  const loginDraft = loginInput.trim().replace(/^@/, '')
  const isAdded = repoDraft !== null && bot.github.repos.some((repo) => repo.toLowerCase() === repoDraft.toLowerCase())
  const repoProblem =
    repoInput.trim() === ''
      ? null
      : repoDraft === null
        ? t`Write it as owner/name, or paste its GitHub link.`
        : isAdded
          ? t`${repoDraft} is on the list already.`
          : null
  const loginProblem =
    loginDraft !== '' && !isGithubLogin(loginDraft) ? t`A GitHub username has only letters, digits and dashes.` : null
  const accessName = (access: Access) => translate((ACCESS_OPTIONS[accessLevel(access)] ?? ACCESS_OPTIONS[0]).label)
  const othersAccess = accessName(bot.accessOthersMax)
  const supervised = accessName('supervised')
  const owner = status?.login ?? null
  const agent = kindInfo?.label ?? ''
  const readsAll = kindInfo?.capabilities.limitsReads === false
  const asksAnyway =
    (kind === 'claude' || kind === 'ollama') && (bot.accessOthersMax === 'auto' || bot.accessOthersMax === 'full')
  return (
    <div className='h-full overflow-y-auto'>
      <div className='mx-auto flex max-w-5xl flex-col gap-8 px-8 py-7'>
        <header className='flex flex-col gap-1'>
          <h1 className='text-lg font-medium'>
            <Trans>Access</Trans>
          </h1>
          <p className='text-[13.5px] text-fg2'>
            <Trans>
              Where {name} can be reached, and who it listens to. Everything runs on this Mac; there is no Mood Code
              server.
            </Trans>
          </p>
        </header>

        <section className='flex flex-col'>
          <SectionLabel>
            <Trans>Channels</Trans>
          </SectionLabel>
          <ChannelRow tag='CH' title={t`Chat`} dot='ok'>
            <Trans>In Mood Code and in the phone app. Always on.</Trans>
          </ChannelRow>
          <ChannelRow
            tag='GH'
            title={t`GitHub`}
            dot={githubDot(bot, status)}
            action={
              <div className='flex items-center gap-2'>
                <Button
                  size='sm'
                  variant='ghost'
                  disabled={!bot.github.enabled || bot.paused}
                  onClick={() => void checkGithubNow()}
                >
                  <RefreshCwIcon data-icon='inline-start' />
                  <Trans>Check now</Trans>
                </Button>
                <Switch
                  checked={bot.github.enabled}
                  aria-label={bot.github.enabled ? t`Stop listening on GitHub` : t`Listen on GitHub`}
                  onCheckedChange={handleGithubOn}
                />
              </div>
            }
          >
            <p>
              {owner === null ? (
                <Trans>
                  Reads mentions, issues, pull requests and CI runs with gh, as the account it is signed in to. Checks
                  every {GITHUB_POLL_SECONDS} s while this Mac is awake. Replies post as you.
                </Trans>
              ) : (
                <Trans>
                  Reads mentions, issues, pull requests and CI runs with gh, signed in as {owner}. Checks every{' '}
                  {GITHUB_POLL_SECONDS} s while this Mac is awake. Replies post as you.
                </Trans>
              )}
            </p>
            <GithubState bot={bot} status={status} now={now} />
            <div className='flex flex-wrap items-center gap-1.5 pt-1'>
              {bot.github.repos.map((repo) => (
                <span
                  key={repo}
                  className='flex items-center gap-1 rounded-[3px] border border-line2 py-0.5 pr-0.5 pl-1.5 font-mono text-[11.5px] text-fg2'
                >
                  {repo}
                  <button
                    type='button'
                    aria-label={t`Stop listening on ${repo}`}
                    onClick={() => handleRemoveRepo(repo)}
                    className='icon-action size-4 [&_svg]:size-3'
                  >
                    <XIcon />
                  </button>
                </span>
              ))}
              <form onSubmit={(event) => void handleAddRepo(event)} className='flex items-center gap-1.5'>
                <Input
                  value={repoInput}
                  onChange={(event) => setRepoInput(event.target.value)}
                  placeholder={t`owner/name`}
                  aria-label={t`Repository to listen on`}
                  aria-invalid={repoProblem !== null}
                  aria-describedby='repo-problem'
                  autoComplete='off'
                  spellCheck={false}
                  className='h-7 w-44 font-mono md:text-[12px]'
                />
                <Button type='submit' size='sm' variant='secondary' disabled={repoDraft === null || isAdded}>
                  <Trans>Add</Trans>
                </Button>
              </form>
            </div>
            <p id='repo-problem' role='status' className='text-warn empty:hidden'>
              {repoProblem}
            </p>
            <div className='flex flex-wrap items-center gap-x-2 gap-y-1 pt-1'>
              <span id='at-once-label'>
                <Trans>Requests at the same time</Trans>
              </span>
              <Select
                value={String(bot.github.atOnce)}
                onValueChange={(value) => void save({ github: { ...bot.github, atOnce: Number(value) } })}
              >
                <SelectTrigger aria-labelledby='at-once-label' size='sm' className='w-16 text-[12.5px]'>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent position='popper' align='start'>
                  <SelectGroup>
                    {AT_ONCE_OPTIONS.map((option) => (
                      <SelectItem key={option} value={String(option)} className='text-[12.5px]'>
                        {option}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
              <span>
                <Trans>
                  The others wait, and {name} tells the person. At most {DIRECT_PER_HOUR} start in an hour.
                </Trans>
              </span>
              {waiting > 0 ? (
                <span className='text-foreground'>{plural(waiting, { one: '# waits now', other: '# wait now' })}</span>
              ) : null}
            </div>
            <p className='pt-1'>
              <Trans>
                How to ask: write <span className='font-mono text-foreground'>{mention}</span> in an issue, a pull
                request or a comment on these repositories. Others need to be on Who can ask.
              </Trans>
            </p>
          </ChannelRow>
          <ServiceChannel service='slack' bot={bot} now={now} />
          <ServiceChannel service='linear' bot={bot} now={now} />
          <ChannelRow tag='WH' title={t`Webhooks`} dot='off' isMuted>
            <Trans>Need a public URL, so a relay or a tunnel. Not in this version.</Trans>
          </ChannelRow>
        </section>

        <section className='flex flex-col gap-3'>
          <SectionLabel>
            <Trans>Who can ask</Trans>
          </SectionLabel>
          <div className='flex flex-wrap items-center gap-1.5'>
            <form onSubmit={(event) => void handleAddAsker(event)} className='flex items-center gap-1.5'>
              <Input
                value={loginInput}
                onChange={(event) => setLoginInput(event.target.value)}
                placeholder={t`GitHub username`}
                aria-label={t`GitHub username to add`}
                aria-invalid={loginProblem !== null}
                aria-describedby='login-problem'
                autoComplete='off'
                spellCheck={false}
                className='h-7 w-44 md:text-[12.5px]'
              />
              <Button type='submit' size='sm' variant='secondary' disabled={!isGithubLogin(loginDraft)}>
                <Trans>Add person</Trans>
              </Button>
            </form>
            <AddPerson bot={bot} service='slack' onAdd={handleAddPerson} />
            <AddPerson bot={bot} service='linear' onAdd={handleAddPerson} />
          </div>
          <p id='login-problem' role='status' className='text-[12.5px] text-warn empty:hidden'>
            {loginProblem}
          </p>
          <p className='flex gap-3 rounded-[3px] border border-warn px-4 py-3 text-[13px] text-fg2'>
            <ShieldIcon aria-hidden className='mt-0.5 size-4 shrink-0 text-warn' />
            <span>
              <Trans>
                Anyone on this list can make {name} run commands on this Mac with your access. Mood Code checks the list
                before a request reaches the agent; it is not left to the prompt. A person you add starts at{' '}
                <strong className='font-medium text-foreground'>{othersAccess}</strong>, the most you gave others in
                Settings, and you can lower it here. Your own GitHub account always stays at{' '}
                <strong className='font-medium text-foreground'>{supervised}</strong>: agents on this Mac can write
                comments from it, and GitHub does not say who did.
              </Trans>
            </span>
          </p>
          {readsAll ? (
            <div className='flex items-center gap-4 rounded-[3px] border border-line2 px-4 py-3 text-[13px]'>
              <div className='flex min-w-0 flex-1 flex-col gap-0.5'>
                <span id='open-reads-label' className='font-medium'>
                  <Trans>Let other people ask anyway</Trans>
                </span>
                <span id='open-reads-hint' className='text-fg2'>
                  <Trans>
                    {agent} can read any file on this Mac, and its answers are public. While this is off, {name} tells
                    them it cannot answer yet. Claude Code and Codex stay inside the folder they work in.
                  </Trans>
                </span>
              </div>
              <Switch
                checked={bot.openReads}
                aria-labelledby='open-reads-label'
                aria-describedby='open-reads-hint'
                onCheckedChange={(openReads) => void save({ openReads })}
              />
            </div>
          ) : kindInfo ? (
            <p className='text-[13px] text-fg2'>
              <Trans>
                For them, {agent} reads only the folder it works in. Anything else on this Mac asks you first.
              </Trans>{' '}
              {asksAnyway ? (
                <Trans>Commands ask you too, although you gave others more access: {agent} cannot limit them.</Trans>
              ) : null}
            </p>
          ) : null}
          <table className='w-full text-left text-[13px]'>
            <thead>
              <tr className='border-b border-line'>
                <th className='py-2 label font-normal'>
                  <Trans>Who</Trans>
                </th>
                <th className='py-2 label font-normal'>
                  <Trans>Where</Trans>
                </th>
                <th className='py-2 label font-normal'>
                  <Trans>Most access</Trans>
                </th>
                <th className='py-2 label font-normal'>
                  <Trans>Can ask for</Trans>
                </th>
                <th className='w-8'>
                  <span className='sr-only'>
                    <Trans>Remove</Trans>
                  </span>
                </th>
              </tr>
            </thead>
            <tbody>
              <tr className='h-11 border-b border-line'>
                <td>
                  {owner ?? <Trans>You</Trans>}{' '}
                  {owner === null ? null : (
                    <span className='text-[12px] text-muted-foreground'>
                      <Trans>you</Trans>
                    </span>
                  )}
                </td>
                <td>
                  <SourceTag tag='CH' />
                </td>
                <td>
                  <AccessLabel access={bot.accessOwner} />
                </td>
                <td className='text-muted-foreground'>
                  <Trans>Everything</Trans>
                </td>
                <td />
              </tr>
              <tr className='h-11 border-b border-line'>
                <td>{owner === null ? <Trans>Your GitHub account</Trans> : <Trans>{owner} on GitHub</Trans>}</td>
                <td>
                  <SourceTag tag='GH' />
                </td>
                <td>
                  <AccessLabel access='supervised' />
                </td>
                <td className='text-muted-foreground'>
                  <Trans>Everything, once you approve it</Trans>
                </td>
                <td />
              </tr>
              {hasLinear ? (
                <tr className='h-11 border-b border-line'>
                  <td>
                    <Trans>Your Linear account</Trans>
                  </td>
                  <td>
                    <SourceTag tag='LN' />
                  </td>
                  <td>
                    <AccessLabel access='supervised' />
                  </td>
                  <td className='text-muted-foreground'>
                    <Trans>Everything, once you approve it</Trans>
                  </td>
                  <td />
                </tr>
              ) : null}
              {bot.askers.map((asker) => (
                <AskerRow
                  key={`${asker.login}:${asker.canAskFor}`}
                  name={asker.login}
                  tag='GH'
                  asker={asker}
                  othersMax={bot.accessOthersMax}
                  onChange={(patch) => handleAsker(asker.login, patch)}
                  onRemove={() => handleRemoveAsker(asker.login)}
                />
              ))}
              {bot.people.map((person) => (
                <AskerRow
                  key={`${person.service}:${person.id}:${person.canAskFor}`}
                  name={person.name}
                  tag={person.service === 'linear' ? 'LN' : 'SL'}
                  asker={person}
                  othersMax={bot.accessOthersMax}
                  onChange={(patch) => handlePerson(person, patch)}
                  onRemove={() => handleRemovePerson(person)}
                />
              ))}
              <tr className='h-11 border-b border-line text-muted-foreground'>
                <td className='text-foreground'>
                  <Trans>Anyone else</Trans>
                </td>
                <td>
                  <Trans>any channel</Trans>
                </td>
                <td>
                  <Trans>Ignored</Trans>
                </td>
                <td>
                  <Trans>Not answered</Trans>
                </td>
                <td />
              </tr>
            </tbody>
          </table>
        </section>

        <section>
          <RulesList
            scheduleId={ruleOwner(bot.id)}
            isCleared={false}
            title={
              <SectionLabel>
                <Trans>Always allowed</Trans>
              </SectionLabel>
            }
            empty={
              <Trans>
                Nothing yet. When {name} asks for permission in its chat during your own request, you can choose Always
                allow, and it is listed here. Requests from others and triggers still ask. Another agent, folder,
                project or access level clears the list.
              </Trans>
            }
          />
        </section>

        <section className='flex flex-col gap-1'>
          <SectionLabel>
            <Trans>Activity</Trans>
          </SectionLabel>
          {activity.length === 0 ? (
            <p className='text-[13px] text-muted-foreground'>
              <Trans>Nothing yet. Requests, dropped requests, trigger runs and replies show here.</Trans>
            </p>
          ) : (
            <ul className='flex flex-col'>
              {activity.slice(0, ACTIVITY_SHOWN).map((entry) => (
                <ActivityRow key={`${entry.at}-${entry.kind}-${entry.url}`} entry={entry} now={now} />
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  )
}

const githubDot = (bot: Bot, status: ChannelStatus | null): Dot => {
  if (!bot.github.enabled || bot.paused || bot.github.repos.length === 0) return 'off'
  switch (status?.state) {
    case 'listening':
      return 'ok'
    case 'rateLimited':
      return 'warn'
    case 'signedOut':
    case 'error':
      return 'bad'
    case 'off':
    case 'paused':
    case undefined:
      return 'off'
  }
}

const SectionLabel = ({ children }: { children: ReactNode }) => (
  <div className='flex items-center gap-3'>
    <h2 className='label'>{children}</h2>
    <span aria-hidden className='h-px flex-1 bg-line' />
  </div>
)

const GithubState = ({ bot, status, now }: { bot: Bot; status: ChannelStatus | null; now: number }) => {
  if (!bot.github.enabled) return null
  if (bot.paused) {
    return (
      <p>
        <Trans>Paused with the bot.</Trans>
      </p>
    )
  }
  if (bot.github.repos.length === 0) {
    return (
      <p>
        <Trans>Add a repository to start listening.</Trans>
      </p>
    )
  }
  const checked = status?.checkedAt == null ? null : timeAgo(status.checkedAt, now)
  const resumes = status?.resumesAt == null ? null : formatClock(status.resumesAt)
  const message = status?.message ?? ''
  switch (status?.state) {
    case 'listening':
      return checked === null ? null : (
        <p>
          <Trans>Checked {checked}.</Trans>
        </p>
      )
    case 'rateLimited':
      return (
        <p className='text-warn'>
          {resumes === null ? (
            <Trans>GitHub asked Mood Code to slow down; it waits before checking again.</Trans>
          ) : (
            <Trans>GitHub asked Mood Code to slow down; it checks again at {resumes}.</Trans>
          )}
        </p>
      )
    case 'signedOut':
      return (
        <p className='text-bad'>
          <Trans>gh is not signed in. Sign in under Settings → Source control, then check again.</Trans>
        </p>
      )
    case 'error':
      return <p className='whitespace-pre-wrap text-bad'>{message}</p>
    case 'off':
    case 'paused':
    case undefined:
      return null
  }
}

const AccessLabel = ({ access }: { access: Access }) => {
  const translate = useTranslate()

  const level = accessLevel(access)
  return (
    <span className='flex items-center gap-1.5'>
      <AccessNotches level={level} />
      {translate(ACCESS_OPTIONS[level]?.label ?? ACCESS_OPTIONS[0].label)}
    </span>
  )
}

type Allowance = Pick<Asker, 'maxAccess' | 'canAskFor'>

type AskerRowProps = {
  name: string
  tag: string
  asker: Allowance
  othersMax: Access
  onChange: (patch: Partial<Allowance>) => void
  onRemove: () => void
}

const AskerRow = ({ name, tag, asker, othersMax, onChange, onRemove }: AskerRowProps) => {
  const { t } = useLingui()
  const translate = useTranslate()

  const [canAskFor, setCanAskFor] = useState(asker.canAskFor)

  const handleBlur = () => {
    if (canAskFor.trim() !== asker.canAskFor) onChange({ canAskFor })
  }

  const options = ACCESS_OPTIONS.filter((option) => accessLevel(option.id) <= accessLevel(othersMax))
  return (
    <tr className='h-11 border-b border-line'>
      <td>{name}</td>
      <td>
        <SourceTag tag={tag} />
      </td>
      <td>
        <Select value={asker.maxAccess} onValueChange={(value) => onChange({ maxAccess: value as Access })}>
          <SelectTrigger aria-label={t`Most access for ${name}`} size='sm' className='w-44 text-[12.5px]'>
            <SelectValue />
          </SelectTrigger>
          <SelectContent position='popper' align='start'>
            <SelectGroup>
              {options.map((option) => (
                <SelectItem key={option.id} value={option.id} className='text-[12.5px]'>
                  <AccessNotches level={accessLevel(option.id)} />
                  {translate(option.label)}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      </td>
      <td className='pr-2'>
        <Input
          value={canAskFor}
          onChange={(event) => setCanAskFor(event.target.value)}
          onBlur={handleBlur}
          onKeyDown={(event) => {
            if (event.key === 'Enter') event.currentTarget.blur()
          }}
          placeholder={t`Anything; the bot reads this`}
          aria-label={t`What ${name} can ask for`}
          className='h-7 md:text-[12.5px]'
        />
      </td>
      <td>
        <button type='button' aria-label={t`Remove ${name}`} onClick={onRemove} className='icon-action'>
          <XIcon />
        </button>
      </td>
    </tr>
  )
}

const DROPPED: ReadonlySet<BotActivity['kind']> = new Set(['dropped', 'nobodyNamed', 'alreadyWorking', 'edited'])

const ActivityRow = ({ entry, now }: { entry: BotActivity; now: number }) => {
  const who = entry.login === null ? null : `@${entry.login}`
  const where = entry.reference
  const detail = entry.detail ?? ''
  const text = (() => {
    switch (entry.kind) {
      case 'dropped':
        return (
          <Trans>
            Dropped {who} on {where}: not on Who can ask
          </Trans>
        )
      case 'received':
        return (
          <Trans>
            Request from {who} on {where}
          </Trans>
        )
      case 'triggerFired':
        return (
          <Trans>
            Trigger “{detail}” fired on {where}
          </Trans>
        )
      case 'answered':
        return <Trans>Replied on {where}</Trans>
      case 'notAnswered':
        return <Trans>Did not reply on {where}: the turn did not finish</Trans>
      case 'replyFailed':
        return (
          <Trans>
            Could not reply on {where}: {detail}
          </Trans>
        )
      case 'nobodyNamed':
        return <Trans>Dropped on {where}: the service does not say who did it</Trans>
      case 'alreadyWorking':
        return <Trans>Dropped on {where}: a run for it is still going</Trans>
      case 'edited':
        return <Trans>Dropped on {where}: the text was edited after it was written</Trans>
    }
  })()
  return (
    <li className='flex h-8 items-center gap-3 border-b border-line text-[12.5px]'>
      <span
        className={cn(
          'min-w-0 flex-1 truncate',
          DROPPED.has(entry.kind) && 'text-muted-foreground',
          entry.kind === 'replyFailed' && 'text-bad'
        )}
      >
        {text}
      </span>
      <button
        type='button'
        onClick={() => void openUrl(entry.url)}
        className='shrink-0 font-mono text-[11.5px] text-signal hover:underline'
      >
        {where}
      </button>
      <span className='w-20 shrink-0 text-right font-mono text-[11.5px] text-muted-foreground tabular-nums'>
        {timeAgo(entry.at, now)}
      </span>
    </li>
  )
}
