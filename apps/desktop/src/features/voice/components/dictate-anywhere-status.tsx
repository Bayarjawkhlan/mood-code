import { Trans, useLingui } from '@lingui/react/macro'
import type { ReactNode } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { SettingsRowFrame } from '@/features/settings/components/settings-card'
import { useSettings } from '@/features/settings/store'
import { useShortcuts } from '@/features/shortcuts/store'
import { formatCombo, keysOf } from '@/features/shortcuts/utils'
import { useTranslate } from '@/lib/i18n'
import { ipc } from '@/lib/ipc'
import type { AnywhereInfo } from '@/lib/ipc'
import { isMacOS } from '@/lib/utils'
import { retryDictateAnywhere, useAnywhere } from '../anywhere'
import { downloadOf } from '../download'
import { useVoice } from '../store'
import { shortcutsWith, triggerKeyText } from '../trigger-key'
import { downloadLine, startVoiceDownload, useOfferedVoiceModel } from '../utils'

const EXAMPLES = 2

export const DictateAnywhereStatus = () => {
  const isOn = useSettings((state) => state.voiceAnywhere)
  const info = useAnywhere((state) => state.info)
  const isModelMissing = useIsModelMissing()

  return (
    <>
      {isOn && info ? (
        <>
          <DictateAnywhereStatusRow info={info} />
          {isModelMissing ? <ModelRow /> : null}
          <KeyNotes info={info} />
        </>
      ) : null}
      <p className='pt-3 text-[12.5px] leading-4.5 text-pretty text-muted-foreground'>
        <PrivacyText asksForKey={info?.asksForKey ?? false} />
      </p>
    </>
  )
}

export const DictateAnywhereStatusRow = ({ info }: { info: AnywhereInfo }) => {
  const { t } = useLingui()
  const isModelMissing = useIsModelMissing()

  return (
    <SettingsRowFrame
      id='dictate-anywhere-status'
      title={t`Status`}
      description={
        <span role='status'>
          <StatusText info={info} isModelMissing={isModelMissing} />
        </span>
      }
    >
      <StatusButtons info={info} />
    </SettingsRowFrame>
  )
}

export const useIsModelMissing = () => {
  const selected = useSettings((state) => state.voiceModel)
  const models = useVoice((state) => state.models)
  return models !== null && !models.some((model) => model.id === selected && model.installed)
}

const PrivacyText = ({ asksForKey }: { asksForKey: boolean }) =>
  asksForKey ? (
    <Trans>
      What it can see: your desktop tells Mood Code when the key you chose there is pressed and let go, and nothing else
      you type. The sound stays on this computer and is never saved.
    </Trans>
  ) : (
    <Trans>
      What it can see: while this is on, Mood Code listens for the one key above and ignores all others. While you hold
      it, it also notices that another key was pressed, but not which one. While a dictation runs, Escape cancels it.
      Before a paste it looks at which app is in front and whether you are in a password field, and never types into
      one. Keys and sound are never saved, and nothing is sent anywhere.
    </Trans>
  )

type StatusTextProps = { info: AnywhereInfo; isModelMissing: boolean }

const StatusText = ({ info, isModelMissing }: StatusTextProps) => {
  const { status } = info
  switch (status.type) {
    case 'off':
    case 'starting':
      return <Trans>Starting…</Trans>
    case 'on':
      if (isModelMissing) return <Trans>Waiting for the speech model.</Trans>
      return info.canPaste ? (
        <Trans>Ready in every app.</Trans>
      ) : (
        <Trans>
          Ready. On Wayland no app may paste into another one, so the text goes to the clipboard and you paste it with
          Ctrl+V.
        </Trans>
      )
    case 'notAllowed':
      return (
        <Trans>
          Waiting for a permission. Turn on Mood Code under Privacy & Security → Accessibility. macOS asks for it
          because the key works in other apps and the text is pasted there.
        </Trans>
      )
    case 'noPortal':
      return (
        <Trans>
          Not supported here. This desktop runs on Wayland and offers no global shortcuts to apps. Recent versions of
          GNOME and KDE Plasma do, and so does an X11 session.
        </Trans>
      )
    case 'failed': {
      const { message } = status
      return <Trans>It does not run: {message}</Trans>
    }
  }
}

const StatusButtons = ({ info }: { info: AnywhereInfo }) => {
  const { t } = useLingui()

  const run = (action: Promise<void>) =>
    void action.catch((error: unknown) =>
      toast.error(t`Could not open the system settings`, { description: String(error) })
    )

  switch (info.status.type) {
    case 'notAllowed':
      return (
        <div className='flex gap-2'>
          <Button variant='ghost' size='sm' onClick={() => run(ipc.permissionRequest('accessibility'))}>
            <Trans>Ask macOS</Trans>
          </Button>
          <Button variant='outline' size='sm' onClick={() => run(ipc.permissionOpenSettings('accessibility'))}>
            <Trans>Open System Settings</Trans>
          </Button>
        </div>
      )
    case 'failed':
      return (
        <Button variant='outline' size='sm' onClick={retryDictateAnywhere}>
          <Trans>Try again</Trans>
        </Button>
      )
    default:
      return null
  }
}

const ModelRow = () => {
  const { t } = useLingui()
  const offered = useOfferedVoiceModel()
  const download = useVoice((state) => state.download)

  const own = downloadOf(download, offered)
  return (
    <SettingsRowFrame
      id='dictate-anywhere-model'
      title={t`Speech model`}
      description={own?.type === 'running' ? downloadLine(own) : <Trans>Dictation needs the speech model first.</Trans>}
    >
      {own?.type === 'running' ? null : (
        <Button
          id='dictate-anywhere-model'
          variant='outline'
          size='sm'
          disabled={download.type === 'running'}
          onClick={() => void startVoiceDownload(offered)}
        >
          <Trans>Download</Trans>
        </Button>
      )}
    </SettingsRowFrame>
  )
}

const KeyNotes = ({ info }: { info: AnywhereInfo }) => {
  const translate = useTranslate()
  const chosen = useSettings((state) => state.voiceAnywhereKey)
  const commands = useShortcuts((state) => state.commands)
  const overrides = useShortcuts((state) => state.overrides)

  const key = chosen === 'default' ? info.defaultKey : chosen
  const shared = info.asksForKey ? [] : shortcutsWith(key, Object.values(commands), overrides)
  const examples = shared
    .slice(0, EXAMPLES)
    .map((command) => {
      const binding = keysOf(command, overrides)
      return binding ? `${translate(command.title)} (${formatCombo(binding)})` : translate(command.title)
    })
    .join(', ')
  const name = triggerKeyText(key)
  const count = shared.length
  return (
    <>
      {info.asksForKey ? (
        <KeyNote>
          <Trans>Your desktop asks you which keys to use. {name} is only a proposal.</Trans>
        </KeyNote>
      ) : null}
      {!isMacOS() && key === 'AltRight' ? (
        <KeyNote>
          <Trans>On many keyboards this key types characters such as @ and €. They still work.</Trans>
        </KeyNote>
      ) : null}
      {count > 0 ? (
        <KeyNote>
          <Trans>
            Shared with {count} of Mood Code’s own shortcuts, such as {examples}. They still work: the second key
            cancels the dictation.
          </Trans>
        </KeyNote>
      ) : null}
    </>
  )
}

const KeyNote = ({ children }: { children: ReactNode }) => (
  <p className='border-b border-line py-3 text-[12.5px] leading-4.5 text-pretty text-muted-foreground'>{children}</p>
)
