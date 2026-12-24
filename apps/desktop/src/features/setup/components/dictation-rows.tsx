import { Trans, useLingui } from '@lingui/react/macro'
import { useEffect } from 'react'
import { Button } from '@/components/ui/button'
import { Progress } from '@/components/ui/progress'
import { MicrophoneSelect } from '@/features/settings/components/microphone-select'
import { SettingsRowFrame } from '@/features/settings/components/settings-card'
import { formatMegabytes } from '@/features/settings/utils'
import { downloadFraction, downloadOf } from '@/features/voice/download'
import { useVoice } from '@/features/voice/store'
import {
  cancelVoiceDownload,
  downloadLine,
  failureMessage,
  loadVoiceModels,
  startVoiceDownload,
  useOfferedVoiceModel,
  voiceModelName
} from '@/features/voice/utils'
import { CheckIcon, DownloadIcon } from 'lucide-react'
import { DictateAnywhereRows } from './dictate-anywhere-rows'

export const DictationRows = () => {
  const { t } = useLingui()
  const offered = useOfferedVoiceModel()
  const models = useVoice((state) => state.models)
  const download = useVoice((state) => state.download)

  useEffect(() => {
    loadVoiceModels().catch((error: unknown) => console.error('Could not check the speech models', error))
  }, [])

  // Another one can be on its way from Settings.
  const id = download.type === 'running' ? download.model : offered
  const model = models?.find((candidate) => candidate.id === id)
  const own = downloadOf(download, id)
  const name = voiceModelName(id)
  const hasSmaller = model !== undefined && models?.some((other) => other.sizeBytes < model.sizeBytes)
  const size = model ? formatMegabytes(model.sizeBytes) : ''
  return (
    <>
      <SettingsRowFrame
        id='setup-voice-model'
        title={t`Speech model`}
        description={
          <span className='flex flex-col gap-1'>
            {hasSmaller ? (
              <Trans>Speak instead of typing. It runs on this computer. Smaller models are in Settings → Voice.</Trans>
            ) : (
              <Trans>Speak instead of typing. It runs on this computer. Other models are in Settings → Voice.</Trans>
            )}
            {own?.type === 'running' ? (
              <span className='flex flex-col gap-1 tabular-nums'>
                {downloadLine(own)}
                <Progress value={downloadFraction(own) * 100} className='max-w-80' aria-label={t`Download progress`} />
              </span>
            ) : own?.type === 'failed' ? (
              <span role='alert' className='text-destructive'>
                {failureMessage(own.failure)}
              </span>
            ) : null}
          </span>
        }
      >
        {model?.installed ? (
          <span className='flex items-center gap-1.5 text-[12.5px] text-fg2'>
            <CheckIcon aria-hidden className='size-3.5 text-ok' />
            <Trans>{name} is ready</Trans>
          </span>
        ) : own?.type === 'running' ? (
          <Button id='setup-voice-model' variant='ghost' size='sm' onClick={cancelVoiceDownload}>
            <Trans>Cancel</Trans>
          </Button>
        ) : (
          <Button
            id='setup-voice-model'
            aria-describedby='setup-voice-model-description'
            variant='outline'
            size='sm'
            disabled={!model}
            onClick={() => void startVoiceDownload(id)}
          >
            <DownloadIcon data-icon='inline-start' />
            {own?.type === 'failed' ? (
              <Trans>Try again</Trans>
            ) : model === undefined ? (
              <Trans>Download</Trans>
            ) : (
              <Trans>
                Download {name} ({size})
              </Trans>
            )}
          </Button>
        )}
      </SettingsRowFrame>
      <SettingsRowFrame
        id='setup-microphone'
        title={t`Microphone`}
        description={t`Test asks the system for the microphone and shows how loud you are.`}
      >
        <MicrophoneSelect id='setup-microphone' describedBy='setup-microphone-description' />
      </SettingsRowFrame>
      <DictateAnywhereRows />
    </>
  )
}
