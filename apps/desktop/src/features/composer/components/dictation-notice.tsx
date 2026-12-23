import { Trans, useLingui } from '@lingui/react/macro'
import { Button } from '@/components/ui/button'
import { Progress } from '@/components/ui/progress'
import { downloadFraction } from '@/features/voice/download'
import { useVoice } from '@/features/voice/store'
import {
  cancelVoiceDownload,
  downloadLine,
  failureMessage,
  startVoiceDownload,
  voiceModelName
} from '@/features/voice/utils'

export const DictationNotice = () => {
  const { t } = useLingui()

  const download = useVoice((state) => state.download)
  const isOpen = useVoice((state) => state.isNoticeOpen)

  if (!isOpen || download.type === 'idle') return null

  const name = voiceModelName(download.model)
  return (
    <div
      data-dictation-notice
      className='flex items-start gap-3 border-b border-border py-2 pl-5 text-xs text-muted-foreground'
    >
      {download.type === 'running' ? (
        <>
          <div className='flex min-w-0 flex-1 flex-col gap-1'>
            <p role='status' className='text-foreground'>
              <Trans>Dictation needs {name} first. You can record as soon as the download is done.</Trans>
            </p>
            <p className='tabular-nums'>{downloadLine(download)}</p>
            <Progress
              value={downloadFraction(download) * 100}
              className='max-w-80'
              aria-label={t`Speech model download`}
            />
          </div>
          <Button type='button' variant='ghost' size='sm' onClick={cancelVoiceDownload}>
            <Trans>Cancel</Trans>
          </Button>
        </>
      ) : (
        <>
          <div className='flex min-w-0 flex-1 flex-col gap-1'>
            <p className='text-foreground'>
              <Trans>Could not download {name}</Trans>
            </p>
            <p role='alert'>{failureMessage(download.failure)}</p>
          </div>
          <Button type='button' variant='outline' size='sm' onClick={() => void startVoiceDownload(download.model)}>
            <Trans>Try again</Trans>
          </Button>
          <Button type='button' variant='ghost' size='sm' onClick={() => useVoice.setState({ isNoticeOpen: false })}>
            <Trans>Close</Trans>
          </Button>
        </>
      )}
    </div>
  )
}
