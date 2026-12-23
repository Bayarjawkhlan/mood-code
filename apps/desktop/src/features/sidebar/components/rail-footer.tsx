import { Plural, Trans, useLingui } from '@lingui/react/macro'
import { StatusRing } from '@/components/status-ring'
import type { RingState } from '@/components/status-ring'
import { isOnBotPage } from '@/features/bots/chats'
import { useEnvironments } from '@/features/environments/store'
import { useProviders } from '@/features/models/store'
import { hasPendingUpdate } from '@/features/models/update-rules'
import { providerLabel } from '@/features/models/utils'
import { PhoneAccessButton } from '@/features/remote/components/phone-access-button'
import { useSettingsPage } from '@/features/settings/store'
import { ActivityMenu } from '@/features/shell/components/activity-menu'
import { BarButton } from '@/features/shell/components/bar-button'
import { UpdateItem } from '@/features/updates/components/update-item'
import { openUsageDashboard } from '@/features/usage/utils'
import { useWorkspace } from '@/features/workspace/store'
import { threadBucket } from '@/features/workspace/utils'
import type { EnvironmentStatus } from '@/lib/ipc'
import { cn } from '@/lib/utils'
import { GaugeIcon, MonitorIcon, SettingsIcon } from 'lucide-react'

const environmentRing = (status: EnvironmentStatus): RingState => {
  switch (status.state) {
    case 'connected':
      return 'idle'
    case 'connecting':
    case 'updating':
      return 'working'
    case 'needsUpdate':
      return 'needsYou'
    case 'offline':
    case 'revoked':
      return 'failed'
  }
}

export const Computers = ({ now }: { now: number }) => {
  const { t } = useLingui()
  const environments = useEnvironments((state) => state.environments)
  const countsKey = useWorkspace((state) =>
    state.threads
      .filter(
        (thread) =>
          thread.schedule === undefined &&
          thread.helper === undefined &&
          !isOnBotPage(thread) &&
          threadBucket(thread, now) === 'active'
      )
      .map((thread) => thread.environmentId ?? '')
      .join('\n')
  )

  if (environments.length === 0) return null

  const owners = countsKey === '' ? [] : countsKey.split('\n')
  const countOf = (environmentId: string) => owners.filter((owner) => owner === environmentId).length
  const rows = [
    { id: '', name: t`This Mac`, ring: 'idle' as const },
    ...environments.map((environment) => ({
      id: environment.id,
      name: environment.name,
      ring: environmentRing(environment.status)
    }))
  ]
  return (
    <ul aria-label={t`Computers`} className='flex flex-col gap-px'>
      {rows.map((row) => (
        <li key={row.id}>
          <button
            type='button'
            onClick={() => useSettingsPage.getState().open('environments')}
            className='flex h-6 w-full items-center gap-2 rounded-[3px] px-2 text-[12px] text-fg2 focus-ring hover:bg-raise/60 hover:text-foreground'
          >
            <StatusRing state={row.ring} className='size-3.5' />
            <span className='min-w-0 flex-1 truncate text-left'>{row.name}</span>
            <span className='font-mono text-[11px] text-muted-foreground'>
              <Plural value={countOf(row.id)} one='# thread' other='# threads' />
            </span>
          </button>
        </li>
      ))}
    </ul>
  )
}

export const UsageMeter = () => {
  const instances = useProviders((state) => state.instances)
  const usage = useProviders((state) => state.usage)
  const lastChoice = useProviders((state) => state.lastChoice)

  const candidates = [lastChoice?.instanceId, ...instances.map((instance) => instance.id)]
  const instanceId = candidates.find(
    (id) => id !== undefined && usage[id]?.windows.some((window) => window.kind === 'fiveHour')
  )
  const instance = instances.find((item) => item.id === instanceId)
  const window = instanceId ? usage[instanceId]?.windows.find((item) => item.kind === 'fiveHour') : undefined
  if (!instance || !window) return null

  const used = Math.round(Math.min(1, Math.max(0, window.usedFraction)) * 100)
  const provider = providerLabel(instance.kind)
  const tone = used >= 90 ? 'bg-bad' : used >= 70 ? 'bg-warn' : 'bg-fg2'
  return (
    <button
      type='button'
      onClick={openUsageDashboard}
      className='flex h-6 w-full items-center gap-2 rounded-[3px] px-2 focus-ring hover:bg-raise/60'
    >
      <span className='shrink-0 label'>
        <Trans>{provider} 5h</Trans>
      </span>
      <span aria-hidden className='h-1 min-w-6 flex-1 overflow-hidden bg-line'>
        <span className={cn('block h-full', tone)} style={{ width: `${used}%` }} />
      </span>
      <span className='font-mono text-[11px] text-muted-foreground tabular-nums'>
        <Trans>{used}% used</Trans>
      </span>
    </button>
  )
}

export const FooterButtons = ({ isCollapsed }: { isCollapsed: boolean }) => {
  const { t } = useLingui()
  const hasCliUpdate = useProviders((state) => hasPendingUpdate(state.instances, state.statuses))

  return (
    <div className={cn('flex items-center gap-0.5', isCollapsed && 'flex-col')}>
      <PhoneAccessButton />
      <BarButton
        label={t`Usage`}
        command='view.usage'
        side={isCollapsed ? 'right' : 'top'}
        className='size-8'
        onClick={openUsageDashboard}
      >
        <GaugeIcon />
      </BarButton>
      <ActivityMenu side={isCollapsed ? 'right' : 'top'} />
      <BarButton
        label={t`Environments`}
        side={isCollapsed ? 'right' : 'top'}
        className='size-8'
        onClick={() => useSettingsPage.getState().open('environments')}
      >
        <MonitorIcon />
      </BarButton>
      <span aria-hidden className={isCollapsed ? 'h-1' : 'flex-1'} />
      <UpdateItem />
      <BarButton
        label={hasCliUpdate ? t`Settings · Agent CLI update available` : t`Settings`}
        command='general.settings'
        side={isCollapsed ? 'right' : 'top'}
        className='relative size-8'
        onClick={() => useSettingsPage.getState().open()}
      >
        <SettingsIcon />
        {hasCliUpdate ? (
          <span aria-hidden className='absolute top-1.5 right-1.5 size-1.5 rounded-full bg-signal' />
        ) : null}
      </BarButton>
    </div>
  )
}
