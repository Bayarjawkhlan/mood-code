import { Trans, useLingui } from '@lingui/react/macro'
import { SettingsRowFrame } from '@/features/settings/components/settings-card'
import { useSettings } from '@/features/settings/store'
import { useAnywhere } from '@/features/voice/anywhere'
import { DictateAnywhereStatusRow, useIsModelMissing } from '@/features/voice/components/dictate-anywhere-status'
import { DictateAnywhereSwitch } from '@/features/voice/components/dictate-anywhere-switch'
import { triggerKeyText } from '@/features/voice/trigger-key'

export const DictateAnywhereRows = () => {
  const { t } = useLingui()
  const isOn = useSettings((state) => state.voiceAnywhere)
  const chosen = useSettings((state) => state.voiceAnywhereKey)
  const info = useAnywhere((state) => state.info)
  const isModelMissing = useIsModelMissing()

  const key = triggerKeyText(chosen === 'default' ? (info?.defaultKey ?? chosen) : chosen)
  return (
    <>
      <SettingsRowFrame
        id='setup-dictate-anywhere'
        title={t`Dictate anywhere`}
        description={
          <span className='flex flex-col gap-1'>
            <Trans>
              Hold {key} in any app, speak and let go. The text goes into the input you are in. Settings → Voice changes
              the key.
            </Trans>
            <span>
              {info?.asksForKey ? (
                <Trans>
                  What it can see: only that your key was pressed. Your desktop tells Mood Code nothing else.
                </Trans>
              ) : (
                <Trans>
                  What it can see: this one key, not what you type. Before a paste also which app is in front, and
                  whether you are in a password field.
                </Trans>
              )}
            </span>
            {isModelMissing && !isOn ? (
              <span>
                <Trans>It needs a speech model. Turning it on starts the download.</Trans>
              </span>
            ) : null}
          </span>
        }
      >
        <DictateAnywhereSwitch id='setup-dictate-anywhere' describedBy='setup-dictate-anywhere-description' />
      </SettingsRowFrame>
      {isOn && info ? <DictateAnywhereStatusRow info={info} /> : null}
    </>
  )
}
