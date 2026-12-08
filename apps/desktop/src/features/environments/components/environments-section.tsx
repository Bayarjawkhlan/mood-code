import { Trans, useLingui } from '@lingui/react/macro'
import { useState } from 'react'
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
import { Spinner } from '@/components/ui/spinner'
import { instanceSummary } from '@/features/models/utils'
import { Group } from '@/features/remote/components/devices-section'
import { splitFingerprint } from '@/features/remote/utils'
import { AgentLogo } from '@/features/threads/components/agent-logo'
import { MEDIUM_DATE, formatDate, useDateFormat } from '@/lib/dates'
import type { Environment } from '@/lib/ipc'
import { cn } from '@/lib/utils'
import { LaptopIcon, MonitorIcon } from 'lucide-react'
import { useEnvironments } from '../store'
import {
  canUpdateRemotely,
  isConnected,
  openTerminalOn,
  providersOf,
  reconnectEnvironment,
  removeEnvironment,
  renameEnvironment,
  statusDetail,
  statusLabel,
  updateEnvironment,
  viaLabel
} from '../utils'
import { AddEnvironmentDialog } from './add-environment-dialog'

const RenameForm = ({ environment, onDone }: { environment: Environment; onDone: () => void }) => {
  const { t } = useLingui()
  const [name, setName] = useState(environment.name)

  const handleSave = async () => {
    if (name.trim() !== '' && name !== environment.name) await renameEnvironment(environment.id, name)
    onDone()
  }

  return (
    <form
      className='flex flex-1 gap-2'
      onSubmit={(event) => {
        event.preventDefault()
        void handleSave()
      }}
    >
      <Input
        autoFocus
        aria-label={t`Environment name`}
        value={name}
        maxLength={64}
        onChange={(event) => setName(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.stopPropagation()
            onDone()
          }
        }}
        className='h-7 text-[13px]'
      />
      <Button type='submit' size='sm' variant='secondary'>
        <Trans>Save</Trans>
      </Button>
    </form>
  )
}

const EnvironmentRow = ({ environment }: { environment: Environment }) => {
  const { t } = useLingui()
  useDateFormat()
  const providers = useEnvironments((state) => state.providers[environment.id])

  const [isRenaming, setIsRenaming] = useState(false)
  const [isRemoving, setIsRemoving] = useState(false)
  const [isUpdating, setIsUpdating] = useState(false)

  const handleUpdate = async () => {
    setIsUpdating(true)
    await updateEnvironment(environment)
    setIsUpdating(false)
  }

  const connected = isConnected(environment.status)
  const detail = statusDetail(environment)
  const added = formatDate(environment.addedAt, MEDIUM_DATE)
  const accounts = connected ? providersOf(providers) : []
  return (
    <div className='flex flex-col gap-2 px-4 py-3'>
      <div className='flex min-h-7 items-center gap-3'>
        <LaptopIcon aria-hidden className='size-4 shrink-0 text-muted-foreground' />
        {isRenaming ? (
          <RenameForm environment={environment} onDone={() => setIsRenaming(false)} />
        ) : (
          <>
            <div className='flex min-w-0 flex-1 items-center gap-2 text-[13px] text-foreground'>
              <span className='truncate'>{environment.name}</span>
              <span className='flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground'>
                <span
                  aria-hidden
                  className={cn(
                    'size-1.5 rounded-full',
                    connected
                      ? 'bg-git-added'
                      : environment.status.state === 'connecting' || environment.status.state === 'updating'
                        ? 'bg-git-modified'
                        : 'bg-destructive'
                  )}
                />
                {statusLabel(environment.status)}
              </span>
            </div>
            {connected ? (
              <Button variant='ghost' size='sm' onClick={() => openTerminalOn(environment)}>
                <Trans>Open terminal</Trans>
              </Button>
            ) : null}
            {canUpdateRemotely(environment) ? (
              <Button variant='secondary' size='sm' disabled={isUpdating} onClick={() => void handleUpdate()}>
                {isUpdating ? <Spinner /> : null}
                <Trans>Update</Trans>
              </Button>
            ) : null}
            {connected || environment.status.state === 'updating' ? null : (
              <Button variant='ghost' size='sm' onClick={() => void reconnectEnvironment(environment.id)}>
                <Trans>Try again</Trans>
              </Button>
            )}
            <Button variant='ghost' size='sm' onClick={() => setIsRenaming(true)}>
              <Trans>Rename</Trans>
            </Button>
            <Button variant='ghost' size='sm' onClick={() => setIsRemoving(true)}>
              <Trans>Remove</Trans>
            </Button>
          </>
        )}
      </div>
      <div className='flex flex-col gap-1 pl-7 text-xs text-muted-foreground'>
        {detail ? (
          <span className={cn(!connected && environment.status.state !== 'updating' && 'text-destructive')}>
            {detail}
          </span>
        ) : null}
        <span className='truncate'>
          {environment.machineName} · {viaLabel(environment)} · {t`added ${added}`} ·{' '}
          <span className='font-mono'>{splitFingerprint(environment.fingerprint)}</span>
        </span>
        {accounts.length > 0 ? (
          <ul className='flex flex-wrap gap-x-3 gap-y-1'>
            {accounts.map(({ instance, status }) => (
              <li key={instance.id} className='flex items-center gap-1'>
                <AgentLogo agent={instance.kind} className='size-3.5' />
                {instanceSummary(instance, status ?? undefined)}
              </li>
            ))}
          </ul>
        ) : null}
      </div>
      <AlertDialog open={isRemoving} onOpenChange={setIsRemoving}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              <Trans>Remove {environment.name}?</Trans>
            </AlertDialogTitle>
            <AlertDialogDescription>
              <Trans>
                Its threads leave this window and its key is forgotten. Nothing changes on the other computer; revoke
                this Mac there in Settings → Devices.
              </Trans>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>
              <Trans>Cancel</Trans>
            </AlertDialogCancel>
            <AlertDialogAction variant='destructive' onClick={() => void removeEnvironment(environment)}>
              <Trans>Remove</Trans>
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}

export const EnvironmentsSection = () => {
  const { t } = useLingui()
  const environments = useEnvironments((state) => state.environments)

  const [isAdding, setIsAdding] = useState(false)

  return (
    <div className='flex flex-col gap-6'>
      <Group
        title={t`Environments`}
        description={t`Computers whose projects and threads you can drive from this window.`}
        action={
          <Button size='sm' onClick={() => setIsAdding(true)}>
            <Trans>Add environment</Trans>
          </Button>
        }
      >
        <div className='flex min-h-11 items-center gap-3 px-4 py-2'>
          <MonitorIcon aria-hidden className='size-4 shrink-0 text-muted-foreground' />
          <span className='flex-1 text-[13px] text-foreground'>
            <Trans>This Mac</Trans>
          </span>
          <span className='text-xs text-muted-foreground'>
            <Trans>Local</Trans>
          </span>
        </div>
        {environments.map((environment) => (
          <EnvironmentRow key={environment.id} environment={environment} />
        ))}
      </Group>
      <AddEnvironmentDialog open={isAdding} onOpenChange={setIsAdding} />
    </div>
  )
}
