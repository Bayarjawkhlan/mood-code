import { Trans, useLingui } from '@lingui/react/macro'
import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { useTranslate } from '@/lib/i18n'
import { ipc } from '@/lib/ipc'
import type { OsPermission, OsPermissionId } from '@/lib/ipc'
import { cn } from '@/lib/utils'
import { RefreshCwIcon } from 'lucide-react'
import { OS_PERMISSIONS } from '../constants'
import { SettingsRowFrame } from './settings-card'

export const PermissionsSection = () => {
  const { t } = useLingui()

  const [permissions, setPermissions] = useState<Array<OsPermission> | null>(null)
  const [isChecking, setIsChecking] = useState(false)

  const load = useCallback(
    () =>
      ipc.permissionsList().then(setPermissions, (error: unknown) => {
        toast.error(t`Could not check permissions`, { description: String(error) })
      }),
    [t]
  )

  // Coming back from System Settings is when a status most likely changed.
  useEffect(() => {
    void load()
    const handleFocus = () => void load()
    window.addEventListener('focus', handleFocus)
    return () => window.removeEventListener('focus', handleFocus)
  }, [load])

  const handleRefresh = async () => {
    setIsChecking(true)
    await load()
    setIsChecking(false)
  }

  const handleRequest = async (id: OsPermissionId) => {
    try {
      await ipc.permissionRequest(id)
    } catch (error) {
      toast.error(t`Could not ask for the permission`, { description: String(error) })
    }
    await load()
  }

  const handleOpen = (id: OsPermissionId) =>
    void ipc.permissionOpenSettings(id).catch((error: unknown) => {
      toast.error(t`Could not open settings`, { description: String(error) })
    })

  return (
    <div className='flex flex-col gap-2'>
      <div className='flex items-center justify-between gap-2 px-4'>
        <p className='text-xs text-muted-foreground'>
          <Trans>What this computer lets Mood Code and the tools it runs use.</Trans>
        </p>
        <Button variant='outline' size='sm' disabled={isChecking} onClick={() => void handleRefresh()}>
          <RefreshCwIcon data-icon='inline-start' className={cn(isChecking && 'animate-spin')} />
          <Trans>Refresh</Trans>
        </Button>
      </div>
      <div className='divide-y rounded-lg border bg-card'>
        {permissions === null ? (
          <p className='flex items-center gap-2 px-4 py-3 text-xs text-muted-foreground'>
            <Spinner className='size-3' />
            <Trans>Checking…</Trans>
          </p>
        ) : (
          permissions.map((permission) => (
            <PermissionRow
              key={permission.id}
              permission={permission}
              onRequest={() => void handleRequest(permission.id)}
              onOpen={() => handleOpen(permission.id)}
            />
          ))
        )}
      </div>
    </div>
  )
}

type PermissionRowProps = { permission: OsPermission; onRequest: () => void; onOpen: () => void }

const PermissionRow = ({ permission, onRequest, onOpen }: PermissionRowProps) => {
  const { t } = useLingui()
  const translate = useTranslate()

  const labels = OS_PERMISSIONS[permission.id]
  const id = `permission-${permission.id}`
  const status = {
    granted: t`Granted`,
    notGranted: t`Not granted`,
    notAsked: t`Not asked yet`,
    unknown: t`Check manually`
  }[permission.status]
  return (
    <SettingsRowFrame id={id} title={translate(labels.title)} description={translate(labels.description)}>
      <span className='flex items-center gap-2'>
        <span className='flex items-center gap-1.5 text-xs text-muted-foreground'>
          <span
            aria-hidden
            className={cn(
              'size-1.5 shrink-0 rounded-full',
              permission.status === 'granted' && 'bg-git-added',
              permission.status === 'notAsked' && 'bg-git-modified',
              permission.status === 'notGranted' && 'bg-destructive',
              permission.status === 'unknown' && 'bg-muted-foreground/50'
            )}
          />
          {status}
        </span>
        {permission.canRequest ? (
          <Button id={id} variant='outline' size='sm' onClick={onRequest}>
            <Trans>Request</Trans>
          </Button>
        ) : null}
        <Button
          id={permission.canRequest ? undefined : id}
          variant={permission.canRequest ? 'ghost' : 'outline'}
          size='sm'
          onClick={onOpen}
        >
          <Trans>Open settings</Trans>
        </Button>
      </span>
    </SettingsRowFrame>
  )
}
