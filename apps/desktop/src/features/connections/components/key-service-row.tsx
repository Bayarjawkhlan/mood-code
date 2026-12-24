import { Trans, useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { useBots } from '@/features/bots/store'
import { leftChannels } from '@/features/bots/views'
import { useNow } from '@/hooks/use-now'
import { formatClock, timeAgo, useDateFormat } from '@/lib/dates'
import { useTranslate } from '@/lib/i18n'
import type { ConnectionService } from '@/lib/ipc'
import { SERVICES } from '../constants'
import { connectionOf, useConnections } from '../store'
import type { ConnectionUse } from '../uses'
import { testConnection } from '../utils'
import { DisconnectDialog } from './disconnect-dialog'
import { KeyForm } from './key-form'
import { ServiceMark } from './service-mark'
import { ServiceRow } from './service-row'

const NOW_TICK_MS = 30_000

type KeyServiceRowProps = { service: ConnectionService; uses: ReadonlyArray<ConnectionUse> }

export const KeyServiceRow = ({ service, uses }: KeyServiceRowProps) => {
  const { t } = useLingui()
  const translate = useTranslate()
  const statuses = useConnections((state) => state.statuses)
  const missing = useBots(({ bots, services }) =>
    leftChannels(
      bots.flatMap((bot) => bot.triggers),
      services[service]?.leftChannels
    )
  )

  useDateFormat()

  const [isEditing, setEditing] = useState(false)
  const [isTesting, setTesting] = useState(false)
  const [isLeaving, setLeaving] = useState(false)
  const now = useNow(NOW_TICK_MS)

  const handleTest = async () => {
    setTesting(true)
    await testConnection(service)
    setTesting(false)
  }

  const { name, about } = SERVICES[service]
  const status = connectionOf(statuses, service)
  const form = isEditing ? (
    <KeyForm service={service} onDone={() => setEditing(false)} onCancel={() => setEditing(false)} />
  ) : null
  if (status === null) {
    return (
      <ServiceRow
        mark={<ServiceMark service={service} />}
        name={name}
        badge={statuses === null ? null : t`Not connected`}
        lines={[translate(about)]}
        uses={[]}
        actions={
          isEditing ? null : (
            <Button size='sm' variant='outline' disabled={statuses === null} onClick={() => setEditing(true)}>
              <Trans>Connect…</Trans>
            </Button>
          )
        }
      >
        {form}
      </ServiceRow>
    )
  }

  const { account, lastContactAt, waitsUntil } = status
  const { name: user, workspace } = account
  const isRefused = status.refusedAt !== null
  const contact = lastContactAt === null ? null : timeAgo(lastContactAt, now)
  const waits = waitsUntil === null || waitsUntil <= now ? null : formatClock(waitsUntil)
  const lines = [
    workspace === ''
      ? t`Its key is stored, but the account it belongs to is not known. Test looks it up.`
      : t`Signed in as ${user} in ${workspace}`,
    ...(contact === null ? [] : [t`Last contact: ${contact}`]),
    ...(waits === null ? [] : [t`${name} asked Mood Code to wait until ${waits}.`]),
    ...(missing === '' ? [] : [t`The app is no longer in ${missing}. Invite it there with /invite.`])
  ]
  return (
    <ServiceRow
      mark={<ServiceMark service={service} />}
      name={name}
      badge={isRefused ? t`Key refused` : null}
      lines={lines}
      uses={uses}
      problem={
        isRefused ? t`${name} does not accept the key any more. Nothing is asked until you replace it.` : status.problem
      }
      actions={
        <>
          <Button size='sm' variant='outline' disabled={isTesting} onClick={() => void handleTest()}>
            {isTesting ? <Spinner /> : null}
            <Trans>Test</Trans>
          </Button>
          {isEditing ? null : (
            <Button size='sm' variant={isRefused ? 'default' : 'outline'} onClick={() => setEditing(true)}>
              {SERVICES[service].fields.length > 1 ? <Trans>Replace tokens…</Trans> : <Trans>Replace key…</Trans>}
            </Button>
          )}
          <Button size='sm' variant='outline' onClick={() => setLeaving(true)}>
            <Trans>Disconnect…</Trans>
          </Button>
        </>
      }
    >
      {form}
      <DisconnectDialog service={service} uses={uses} isOpen={isLeaving} onOpenChange={setLeaving} />
    </ServiceRow>
  )
}
