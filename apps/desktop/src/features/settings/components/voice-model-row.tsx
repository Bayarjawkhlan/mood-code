import { Trans, useLingui } from '@lingui/react/macro'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Progress } from '@/components/ui/progress'
import { Spinner } from '@/components/ui/spinner'
import { ipc } from '@/lib/ipc'
import type { VoiceDownloadProgress, VoiceModelStatus } from '@/lib/ipc'
import { DownloadIcon } from 'lucide-react'
import { VOICE_MODEL_BYTES } from '../constants'
import { formatMegabytes } from '../utils'
import { SettingsRowFrame } from './settings-card'

type ModelState =
  | { kind: 'checking' }
  | { kind: 'ready'; status: VoiceModelStatus }
  | { kind: 'downloading'; progress: VoiceDownloadProgress | null }
  | { kind: 'failed'; step: 'check' | 'download'; error: unknown }

export const VoiceModelRow = () => {
  const { t } = useLingui()
  const [state, setState] = useState<ModelState>({ kind: 'checking' })

  useEffect(() => {
    let isCurrent = true
    ipc
      .voiceModelStatus()
      .then((status) => {
        if (isCurrent) setState((previous) => (previous.kind === 'checking' ? { kind: 'ready', status } : previous))
      })
      .catch((error: unknown) => {
        if (isCurrent) setState({ kind: 'failed', step: 'check', error })
      })
    return () => {
      isCurrent = false
    }
  }, [])

  const handleDownload = async () => {
    setState({ kind: 'downloading', progress: null })
    try {
      const status = await ipc.voiceModelDownload((progress) => setState({ kind: 'downloading', progress }))
      setState({ kind: 'ready', status })
    } catch (error) {
      setState({ kind: 'failed', step: 'download', error })
      toast.error(t`Could not download the dictation model`, { description: String(error) })
    }
  }

  const description = () => {
    switch (state.kind) {
      case 'checking':
        return t`Checking…`
      case 'ready':
        return state.status.installed
          ? t`Installed · ${formatMegabytes(state.status.sizeBytes ?? VOICE_MODEL_BYTES)}. Dictation runs on this Mac.`
          : t`Not installed · ${formatMegabytes(VOICE_MODEL_BYTES)} download. Dictation runs on this Mac once it is here.`
      case 'downloading': {
        const total = state.progress?.total ?? VOICE_MODEL_BYTES
        const done = state.progress?.downloaded ?? 0
        return (
          <span className='flex flex-col gap-1.5 pt-0.5'>
            <span>
              <Trans>
                Downloading · {formatMegabytes(done)} of {formatMegabytes(total)}
              </Trans>
            </span>
            <Progress value={(done / total) * 100} className='max-w-80' aria-label={t`Download progress`} />
          </span>
        )
      }
      case 'failed':
        return state.step === 'check'
          ? t`Could not check the model: ${String(state.error)}`
          : t`The download failed: ${String(state.error)}`
    }
  }

  const canDownload = (state.kind === 'ready' && !state.status.installed) || state.kind === 'failed'

  return (
    <SettingsRowFrame id='voice-model' title={t`Speech model (Whisper base)`} description={description()}>
      {state.kind === 'checking' || state.kind === 'downloading' ? (
        <Spinner className='size-4 text-muted-foreground' />
      ) : canDownload ? (
        <Button
          aria-describedby='voice-model-description'
          variant='outline'
          size='sm'
          onClick={() => void handleDownload()}
        >
          <DownloadIcon data-icon='inline-start' />
          {state.kind === 'failed' ? t`Try again` : t`Download`}
        </Button>
      ) : null}
    </SettingsRowFrame>
  )
}
