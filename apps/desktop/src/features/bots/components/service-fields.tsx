import { Trans, useLingui } from '@lingui/react/macro'
import { Input } from '@/components/ui/input'
import { connectionOf, useConnections } from '@/features/connections/store'
import { openServices } from '@/features/connections/utils'
import { EditorField } from '@/features/schedules/components/editor-layout'
import { OptionSelect } from '@/features/schedules/components/option-select'
import { useTranslate } from '@/lib/i18n'
import { ipc } from '@/lib/ipc'
import type { Bot, ConnectionService, Spot } from '@/lib/ipc'
import { XIcon } from 'lucide-react'
import { LINEAR_EVENTS } from '../constants'
import { useBots } from '../store'
import type { TriggerForm } from '../types'
import { mentionText } from '../views'
import { RemotePicker } from './remote-picker'

const loadTeams = async () => (await ipc.linearTeams()).map(({ id, name, key }) => ({ id, name, note: key }))

const loadChannels = async () => (await ipc.slackChannels()).map(({ id, name }) => ({ id, name: `#${name}` }))

type LinearFieldsProps = {
  bot: Bot
  when: TriggerForm['linear']
  onChange: (when: TriggerForm['linear']) => void
}

export const LinearFields = ({ bot, when, onChange }: LinearFieldsProps) => {
  const { t } = useLingui()
  const translate = useTranslate()

  const mention = mentionText(bot.handle)
  return (
    <div className='flex flex-col gap-3.5'>
      <NotConnected service='linear' />
      <NobodyListed bot={bot} service='linear' />
      <EditorField label={t`Event`}>
        <OptionSelect
          label={t`Event`}
          value={when.event}
          options={LINEAR_EVENTS.map(({ id, label }) => ({ value: id, label: translate(label) }))}
          onChange={(event) => onChange({ ...when, event })}
          className='w-72'
        />
      </EditorField>
      {when.event === 'labelAdded' ? (
        <EditorField
          label={t`Label`}
          hint={<Trans>The person who adds the label has to be on Who can ask, not the author of the issue.</Trans>}
        >
          <Input
            value={when.label ?? ''}
            onChange={(event) => onChange({ ...when, label: event.target.value })}
            aria-label={t`Label`}
            autoComplete='off'
            spellCheck={false}
            className='h-7 w-72 font-mono md:text-[12px]'
          />
        </EditorField>
      ) : (
        <p className='text-[12px] text-muted-foreground'>
          <Trans>
            Starts when somebody on Who can ask writes <span className='font-mono text-foreground'>{mention}</span> in a
            comment. A mention from your own account always runs Supervised.
          </Trans>
        </p>
      )}
      <EditorField
        label={t`Teams`}
        hint={<Trans>Checked every minute while this Mac is awake, and up to 24 hours back after a break.</Trans>}
      >
        <Spots
          spots={when.teams}
          add={t`Add team`}
          empty={t`There is no other team this key can read.`}
          load={loadTeams}
          onChange={(teams) => onChange({ ...when, teams })}
        />
      </EditorField>
    </div>
  )
}

type SlackFieldsProps = {
  bot: Bot
  when: TriggerForm['slack']
  onChange: (when: TriggerForm['slack']) => void
}

export const SlackFields = ({ bot, when, onChange }: SlackFieldsProps) => {
  const { t } = useLingui()

  const { handle } = bot
  return (
    <div className='flex flex-col gap-3.5'>
      <NotConnected service='slack' />
      <NobodyListed bot={bot} service='slack' />
      <EditorField
        label={t`Channels`}
        hint={
          <Trans>
            Starts when somebody on Who can ask begins a message there with{' '}
            <span className='font-mono text-foreground'>@Mood Code {handle}</span>. The name of the bot can be left out
            when no other bot listens in the channel. Missing a channel? Type /invite @Mood Code in it.
          </Trans>
        }
      >
        <Spots
          spots={when.channels}
          prefix='#'
          add={t`Add channel`}
          empty={t`The app is in no other channel. Type /invite @Mood Code in the one you want.`}
          load={loadChannels}
          onChange={(channels) => onChange({ ...when, channels })}
        />
      </EditorField>
    </div>
  )
}

export const NotConnected = ({ service }: { service: ConnectionService }) => {
  const statuses = useConnections((state) => state.statuses)

  if (statuses === null || connectionOf(statuses, service) !== null) return null
  const name = service === 'linear' ? 'Linear' : 'Slack'
  return (
    <p className='text-[12.5px] text-warn'>
      <Trans>
        {name} is not connected yet.{' '}
        <button type='button' className='path-link' onClick={openServices}>
          Connect it under Services
        </button>
        .
      </Trans>
    </p>
  )
}

const NobodyListed = ({ bot, service }: { bot: Bot; service: ConnectionService }) => {
  const isConnected = useConnections((state) => connectionOf(state.statuses, service) !== null)
  const setSection = useBots((state) => state.setSection)

  if (!isConnected || bot.people.some((person) => person.service === service)) return null
  return (
    <p className='text-[12.5px] text-warn'>
      {service === 'linear' ? (
        <Trans>Nobody from Linear is on Who can ask yet, so only you can start this.</Trans>
      ) : (
        <Trans>Nobody from Slack is on Who can ask yet, not even you, so no message starts this.</Trans>
      )}{' '}
      <button type='button' className='path-link' onClick={() => setSection(bot.id, 'access')}>
        <Trans>Add people under Access</Trans>
      </button>
    </p>
  )
}

type SpotsProps = {
  spots: ReadonlyArray<Spot>
  prefix?: string
  add: string
  empty: string
  load: () => Promise<ReadonlyArray<Spot & { note?: string }>>
  onChange: (spots: Array<Spot>) => void
}

const Spots = ({ spots, prefix = '', add, empty, load, onChange }: SpotsProps) => {
  const { t } = useLingui()
  return (
    <div className='flex flex-wrap items-center gap-1.5'>
      {spots.map(({ id, name }) => (
        <span
          key={id}
          className='flex items-center gap-1 rounded-[3px] border border-line2 py-0.5 pr-0.5 pl-1.5 font-mono text-[11.5px] text-fg2'
        >
          {`${prefix}${name}`}
          <button
            type='button'
            aria-label={t`Remove ${name}`}
            onClick={() => onChange(spots.filter((spot) => spot.id !== id))}
            className='icon-action size-4 [&_svg]:size-3'
          >
            <XIcon />
          </button>
        </span>
      ))}
      <RemotePicker
        label={add}
        empty={empty}
        picked={spots.map(({ id }) => id)}
        load={load}
        onPick={({ id, name }) => onChange([...spots, { id, name: name.replace(/^#/, '') }])}
      />
    </div>
  )
}
