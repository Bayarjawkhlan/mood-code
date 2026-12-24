import { Trans, useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { SettingsRowFrame } from '@/features/settings/components/settings-card'
import { ipc } from '@/lib/ipc'
import type { NotificationPermission } from '@/lib/ipc'
import { sendTestNotification } from '../utils'

const ID = 'notification-test'

type TestNotificationRowProps = { title?: string; about?: string }

export const TestNotificationRow = ({ title, about }: TestNotificationRowProps) => {
  const { t } = useLingui()

  const [permission, setPermission] = useState<NotificationPermission | null>(null)

  const handleTest = async () => setPermission(await sendTestNotification())

  const handleOpenSettings = () =>
    void ipc
      .notificationSettingsOpen()
      .catch((error: unknown) => console.error('Could not open System Settings', error))

  return (
    <SettingsRowFrame
      id={ID}
      title={title ?? t`Test notification`}
      description={
        permission === 'denied' ? (
          <span className='text-destructive'>
            <Trans>macOS blocks notifications from Mood Code. Allow them in System Settings → Notifications.</Trans>
          </span>
        ) : permission === null ? (
          (about ?? <Trans>Sends a real system notification and plays the sound.</Trans>)
        ) : (
          <Trans>No banner? Check that System Settings → Notifications allows Mood Code, and that Focus is off.</Trans>
        )
      }
    >
      <div className='flex items-center gap-2'>
        {permission !== null ? (
          <Button variant='ghost' size='sm' className='text-[13px]' onClick={handleOpenSettings}>
            <Trans>Open System Settings</Trans>
          </Button>
        ) : null}
        <Button
          id={ID}
          aria-describedby={`${ID}-description`}
          variant='outline'
          size='sm'
          className='text-[13px]'
          onClick={() => void handleTest()}
        >
          <Trans>Send test</Trans>
        </Button>
      </div>
    </SettingsRowFrame>
  )
}
