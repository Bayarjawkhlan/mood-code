import { Trans, useLingui } from '@lingui/react/macro'
import { connectionOf, useConnections } from '@/features/connections/store'
import { formatClock, timeAgo } from '@/lib/dates'
import { ipc } from '@/lib/ipc'
import type { Bot, ConnectionService, Person } from '@/lib/ipc'
import { useBots } from '../store'
import { leftChannels, mentionText } from '../views'
import { ChannelRow } from './channel-row'
import type { Dot } from './channel-row'
import { RemotePicker } from './remote-picker'
import { NotConnected } from './service-fields'

type ServiceChannelProps = { service: ConnectionService; bot: Bot; now: number }

const spotsOf = (bot: Bot, service: ConnectionService) => {
  const names = bot.triggers.flatMap(({ enabled, proposal, when }) => {
    if (!enabled || proposal !== null) return []
    if (service === 'linear') return when.type === 'linear' ? when.teams.map(({ name }) => name) : []
    return when.type === 'slack' ? when.channels.map(({ name }) => `#${name}`) : []
  })
  return [...new Set(names)]
}

export const ServiceChannel = ({ service, bot, now }: ServiceChannelProps) => {
  const { t } = useLingui()
  const isConnected = useConnections((state) => connectionOf(state.statuses, service) !== null)
  const status = useBots((state) => state.services[service] ?? null)
  const setSection = useBots((state) => state.setSection)

  const spots = spotsOf(bot, service)
  const isListening = isConnected && spots.length > 0 && !bot.paused
  const state = isListening ? (status?.state ?? 'off') : 'off'
  const dots: Record<typeof state, Dot> = {
    listening: 'ok',
    rateLimited: 'warn',
    signedOut: 'bad',
    error: 'bad',
    paused: 'off',
    off: 'off'
  }
  const places = spots.join(', ')
  const missing = leftChannels(bot.triggers, status?.leftChannels)
  const { handle, name } = bot
  const mention = mentionText(handle)
  const checked = status?.checkedAt == null ? null : timeAgo(status.checkedAt, now)
  const resumes = status?.resumesAt == null ? null : formatClock(status.resumesAt)
  return (
    <ChannelRow
      tag={service === 'linear' ? 'LN' : 'SL'}
      title={service === 'linear' ? t`Linear` : t`Slack`}
      dot={dots[state]}
    >
      <p>
        {service === 'linear' ? (
          <Trans>
            Starts {name} from a label or a mention in an issue, and answers in a comment. The comment is posted as you.
          </Trans>
        ) : (
          <Trans>Starts {name} when somebody mentions the app in a channel, and answers in the thread.</Trans>
        )}
      </p>
      <NotConnected service={service} />
      {isConnected && spots.length === 0 ? (
        <p>
          <Trans>
            {name} does not listen here yet.{' '}
            <button type='button' className='path-link' onClick={() => setSection(bot.id, 'triggers')}>
              Add a trigger
            </button>{' '}
            to choose where.
          </Trans>
        </p>
      ) : null}
      {isConnected && spots.length > 0 ? (
        <p>
          <Trans>Listens in {places}.</Trans>
        </p>
      ) : null}
      {isConnected && spots.length > 0 && bot.paused ? (
        <p>
          <Trans>Paused with the bot.</Trans>
        </p>
      ) : null}
      {state === 'listening' && checked !== null ? (
        <p>{service === 'linear' ? <Trans>Checked {checked}.</Trans> : <Trans>Connected.</Trans>}</p>
      ) : null}
      {isListening && missing !== '' ? (
        <p className='text-warn'>
          <Trans>The app is no longer in {missing}. Invite it there with /invite.</Trans>
        </p>
      ) : null}
      {isListening && status?.isBehind ? (
        <p>
          <Trans>Still reading what was written while Mood Code did not listen.</Trans>
        </p>
      ) : null}
      {state === 'rateLimited' && resumes !== null ? (
        <p className='text-warn'>
          <Trans>It asked Mood Code to slow down; the next try is at {resumes}.</Trans>
        </p>
      ) : null}
      {state === 'signedOut' ? (
        <p className='text-bad'>
          <Trans>The key is not accepted any more. Replace it under Settings → Services.</Trans>
        </p>
      ) : null}
      {state === 'error' ? (
        <p className='whitespace-pre-wrap text-bad'>
          {status?.message ?? <Trans>The connection is lost. Mood Code keeps trying.</Trans>}
        </p>
      ) : null}
      {isListening ? (
        <p>
          {service === 'linear' ? (
            <Trans>
              How to ask: write <span className='font-mono text-foreground'>{mention}</span> in a comment, or add the
              label of the trigger. Others need to be on Who can ask. A comment that was edited does not count.
            </Trans>
          ) : (
            <Trans>
              How to ask: start each message with <span className='font-mono text-foreground'>@Mood Code {handle}</span>
              , also in a thread. Everybody needs to be on Who can ask, you too. A message that was edited does not
              count, so write a new one.
            </Trans>
          )}
        </p>
      ) : null}
    </ChannelRow>
  )
}

const loadPeople: Record<ConnectionService, () => Promise<Array<{ id: string; name: string }>>> = {
  slack: ipc.slackPeople,
  // Comments from the owner's own account count as the owner's already.
  linear: async () => (await ipc.linearPeople()).filter(({ isMe }) => !isMe).map(({ id, name }) => ({ id, name }))
}

type AddPersonProps = { bot: Bot; service: ConnectionService; onAdd: (person: Person) => void }

export const AddPerson = ({ bot, service, onAdd }: AddPersonProps) => {
  const { t } = useLingui()
  const isConnected = useConnections((state) => connectionOf(state.statuses, service) !== null)

  if (!isConnected) return null
  return (
    <RemotePicker
      label={service === 'linear' ? t`From Linear` : t`From Slack`}
      empty={t`Everybody is on the list already.`}
      picked={bot.people.flatMap((person) => (person.service === service ? [person.id] : []))}
      load={loadPeople[service]}
      onPick={({ id, name }) => onAdd({ service, id, name, maxAccess: bot.accessOthersMax, canAskFor: '' })}
    />
  )
}
