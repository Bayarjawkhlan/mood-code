import { Trans, useLingui } from '@lingui/react/macro'
import { useEffect } from 'react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Progress } from '@/components/ui/progress'
import { Spinner } from '@/components/ui/spinner'
import { canHear, downloadFraction, downloadOf, languageCode } from '@/features/voice/download'
import { useVoice } from '@/features/voice/store'
import {
  cancelVoiceDownload,
  downloadLine,
  failureMessage,
  loadVoiceModels,
  startVoiceDownload
} from '@/features/voice/utils'
import { i18n, useTranslate } from '@/lib/i18n'
import { ipc } from '@/lib/ipc'
import { cn } from '@/lib/utils'
import { DownloadIcon, Trash2Icon } from 'lucide-react'
import { DEFAULT_VOICE_MODEL, VOICE_MODELS } from '../constants'
import { useSettings } from '../store'
import { formatMegabytes, voiceLanguageTag } from '../utils'

export const VoiceModelsCard = () => {
  const { t } = useLingui()
  const translate = useTranslate()
  const selected = useSettings((state) => state.voiceModel)
  const voiceLanguage = useSettings((state) => state.voiceLanguage)
  const update = useSettings((state) => state.update)
  const models = useVoice((state) => state.models)
  const download = useVoice((state) => state.download)

  useEffect(() => {
    loadVoiceModels().catch((error: unknown) =>
      toast.error(t`Could not check the speech models`, { description: String(error) })
    )
  }, [t])

  const handleRemove = async (id: string) => {
    try {
      const wasInstalled = models?.some((model) => model.id === id && model.installed)
      await ipc.voiceModelRemove(id)
      if (downloadOf(download, id)?.type === 'failed') cancelVoiceDownload()
      const left = await loadVoiceModels()
      if (selected === id && wasInstalled) {
        const next = left.find((model) => model.installed)?.id ?? DEFAULT_VOICE_MODEL
        update({ voiceModel: next })
      }
    } catch (error) {
      toast.error(t`Could not remove the speech model`, { description: String(error) })
    }
  }

  const code = languageCode(voiceLanguageTag(voiceLanguage))
  const languageName = code ? (new Intl.DisplayNames([i18n.locale], { type: 'language' }).of(code) ?? code) : ''
  return (
    <section aria-label={t`Speech models`} className='flex flex-col gap-2'>
      <h3 className='label'>
        <Trans>Speech models</Trans>
      </h3>
      <p className='px-4 text-xs text-muted-foreground'>
        <Trans>
          Dictation runs on this computer with the selected model. Bigger models hear better but start slower.
        </Trans>
      </p>
      <div role='radiogroup' aria-label={t`Speech model`} className='settings-rows'>
        {models === null ? (
          <p className='flex items-center gap-2 px-4 py-3 text-xs text-muted-foreground'>
            <Spinner className='size-3' />
            <Trans>Checking…</Trans>
          </p>
        ) : (
          VOICE_MODELS.map((entry) => {
            const model = models.find((candidate) => candidate.id === entry.id)
            if (!model) return null
            const isSelected = selected === entry.id
            const own = downloadOf(download, entry.id)
            const isDownloading = own?.type === 'running'
            const cannotHear = !canHear(model, code)
            const partial = formatMegabytes(model.partialBytes)
            return (
              <div key={entry.id} className='flex items-center gap-3 px-4 py-3'>
                <button
                  type='button'
                  role='radio'
                  aria-checked={isSelected}
                  aria-label={translate(entry.label)}
                  disabled={!model.installed}
                  onClick={() => update({ voiceModel: entry.id })}
                  className={cn(
                    'flex size-4 shrink-0 items-center justify-center rounded-full border focus-ring disabled:opacity-40',
                    isSelected && model.installed && 'border-primary'
                  )}
                >
                  {isSelected && model.installed ? <span className='size-2 rounded-full bg-primary' /> : null}
                </button>
                <div className='flex min-w-0 flex-1 flex-col gap-0.5'>
                  <span className='flex items-center gap-2 text-[13px] text-foreground'>
                    {translate(entry.label)}
                    <Badge variant='secondary' className='text-[11px]'>
                      {translate(entry.quality)}
                    </Badge>
                  </span>
                  <span className='text-xs text-muted-foreground'>
                    {translate(entry.line)} {formatMegabytes(model.sizeBytes)}
                  </span>
                  {cannotHear ? (
                    <span className='text-xs text-destructive'>
                      <Trans>Can’t hear {languageName}, the dictation language.</Trans>
                    </span>
                  ) : null}
                  {own?.type === 'running' ? (
                    <span className='flex flex-col gap-1 pt-1 text-xs text-muted-foreground tabular-nums'>
                      {downloadLine(own)}
                      <Progress
                        value={downloadFraction(own) * 100}
                        className='max-w-80'
                        aria-label={t`Download progress`}
                      />
                    </span>
                  ) : own?.type === 'failed' ? (
                    <span role='alert' className='text-xs text-destructive'>
                      {failureMessage(own.failure)}
                    </span>
                  ) : model.partialBytes > 0 ? (
                    <span className='text-xs text-muted-foreground'>
                      <Trans>{partial} already downloaded</Trans>
                    </span>
                  ) : null}
                </div>
                {isDownloading ? (
                  <Button variant='ghost' size='sm' onClick={cancelVoiceDownload}>
                    <Trans>Cancel</Trans>
                  </Button>
                ) : null}
                {!isDownloading && (model.installed || model.partialBytes > 0) ? (
                  <Button variant='ghost' size='sm' onClick={() => void handleRemove(entry.id)}>
                    <Trash2Icon data-icon='inline-start' />
                    <Trans>Remove</Trans>
                  </Button>
                ) : null}
                {!isDownloading && !model.installed ? (
                  <Button
                    variant='outline'
                    size='sm'
                    disabled={download.type === 'running'}
                    onClick={() => void startVoiceDownload(entry.id)}
                  >
                    <DownloadIcon data-icon='inline-start' />
                    {own?.type === 'failed' ? (
                      <Trans>Try again</Trans>
                    ) : model.partialBytes > 0 ? (
                      <Trans>Continue</Trans>
                    ) : (
                      <Trans>Download</Trans>
                    )}
                  </Button>
                ) : null}
              </div>
            )
          })
        )}
      </div>
    </section>
  )
}
