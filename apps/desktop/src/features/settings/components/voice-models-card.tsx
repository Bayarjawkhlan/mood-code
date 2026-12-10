import { Trans, useLingui } from '@lingui/react/macro'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Progress } from '@/components/ui/progress'
import { Spinner } from '@/components/ui/spinner'
import { i18n, useTranslate } from '@/lib/i18n'
import { ipc } from '@/lib/ipc'
import type { VoiceDownloadProgress, VoiceModelInfo } from '@/lib/ipc'
import { cn } from '@/lib/utils'
import { DownloadIcon, Trash2Icon } from 'lucide-react'
import { DEFAULT_VOICE_MODEL, VOICE_MODELS } from '../constants'
import { useSettings } from '../store'
import { formatMegabytes, voiceLanguageTag } from '../utils'

type Download = { id: string; progress: VoiceDownloadProgress | null }

const languageCode = (setting: string) => voiceLanguageTag(setting)?.split(/[-_]/)[0]?.toLowerCase() ?? null

export const VoiceModelsCard = () => {
  const { t } = useLingui()
  const translate = useTranslate()
  const selected = useSettings((state) => state.voiceModel)
  const voiceLanguage = useSettings((state) => state.voiceLanguage)
  const update = useSettings((state) => state.update)

  const [models, setModels] = useState<Array<VoiceModelInfo> | null>(null)
  const [download, setDownload] = useState<Download | null>(null)

  useEffect(() => {
    let isCurrent = true
    ipc.voiceModels().then(
      (list) => {
        if (isCurrent) setModels(list)
      },
      (error: unknown) => toast.error(t`Could not check the speech models`, { description: String(error) })
    )
    return () => {
      isCurrent = false
    }
  }, [t])

  const replace = (info: VoiceModelInfo) =>
    setModels((current) => current?.map((model) => (model.id === info.id ? info : model)) ?? null)

  const handleDownload = async (id: string) => {
    setDownload({ id, progress: null })
    try {
      replace(await ipc.voiceModelDownload(id, (progress) => setDownload({ id, progress })))
    } catch (error) {
      toast.error(t`Could not download the speech model`, { description: String(error) })
    } finally {
      setDownload(null)
    }
  }

  const handleRemove = async (id: string) => {
    try {
      const info = await ipc.voiceModelRemove(id)
      replace(info)
      if (selected === id) {
        const next = models?.find((model) => model.id !== id && model.installed)?.id ?? DEFAULT_VOICE_MODEL
        update({ voiceModel: next })
      }
    } catch (error) {
      toast.error(t`Could not remove the speech model`, { description: String(error) })
    }
  }

  const code = languageCode(voiceLanguage)
  const languageName = code ? (new Intl.DisplayNames([i18n.locale], { type: 'language' }).of(code) ?? code) : ''
  return (
    <section aria-label={t`Speech models`} className='flex flex-col gap-2'>
      <h3 className='px-4 text-[13px] font-medium text-muted-foreground'>
        <Trans>Speech models</Trans>
      </h3>
      <p className='px-4 text-xs text-muted-foreground'>
        <Trans>
          Dictation runs on this computer with the selected model. Bigger models hear better but start slower.
        </Trans>
      </p>
      <div role='radiogroup' aria-label={t`Speech model`} className='divide-y rounded-lg border bg-card'>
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
            const isDownloading = download?.id === entry.id
            const cannotHear = code !== null && model.languages !== null && !model.languages.includes(code)
            const total = download?.progress?.total ?? model.sizeBytes
            const done = download?.progress?.downloaded ?? 0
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
                  {isDownloading ? (
                    <span className='flex flex-col gap-1 pt-1 text-xs text-muted-foreground'>
                      <Trans>
                        Downloading · {formatMegabytes(done)} of {formatMegabytes(total)}
                      </Trans>
                      <Progress value={(done / total) * 100} className='max-w-80' aria-label={t`Download progress`} />
                    </span>
                  ) : null}
                </div>
                {isDownloading ? (
                  <Spinner className='size-4 text-muted-foreground' />
                ) : model.installed ? (
                  <Button variant='ghost' size='sm' onClick={() => void handleRemove(entry.id)}>
                    <Trash2Icon data-icon='inline-start' />
                    <Trans>Remove</Trans>
                  </Button>
                ) : (
                  <Button
                    variant='outline'
                    size='sm'
                    disabled={download !== null}
                    onClick={() => void handleDownload(entry.id)}
                  >
                    <DownloadIcon data-icon='inline-start' />
                    <Trans>Download</Trans>
                  </Button>
                )}
              </div>
            )
          })
        )}
      </div>
    </section>
  )
}
