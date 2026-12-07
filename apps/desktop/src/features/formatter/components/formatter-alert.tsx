import { Trans } from '@lingui/react/macro'

import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { useSettingsDialog } from '@/features/settings/store'
import type { Project } from '@/features/workspace/types'
import { useTranslate } from '@/lib/i18n'

import { FORMATTERS } from '../constants'
import { useFormatter } from '../store'
import { DownloadButton } from './download-button'
import { InstallCommand } from './install-command'

export const FormatterAlert = ({ project }: { project: Project }) => {
  const missing = useFormatter((state) => state.missing[project.path])
  const declined = useFormatter((state) => state.declined[project.id])
  const decline = useFormatter((state) => state.decline)
  const clearMissing = useFormatter((state) => state.clearMissing)
  const openSettings = useSettingsDialog((state) => state.open)
  const translate = useTranslate()

  const prompt = missing?.find((item) => !(declined ?? []).includes(item.tool))
  if (!prompt) return null

  const info = FORMATTERS[prompt.tool]
  const { name } = info
  const language = translate(info.language)
  return (
    <div className="shrink-0 px-2 pb-2">
      <Alert className="gap-2 bg-background/60 text-[12px]">
        <AlertDescription className="text-[12px] leading-5 text-foreground">
          {prompt.download ? (
            <Trans>
              {name} formats {language} files. Install it into Mood Code’s own folder?
            </Trans>
          ) : (
            <Trans>
              {name} formats {language} files and is not installed.
            </Trans>
          )}
        </AlertDescription>
        {info.install ? (
          <>
            <InstallCommand tool={prompt.tool} command={info.install.command} isCompact />
            <p className="text-[11px] text-muted-foreground">{translate(info.install.note)}</p>
          </>
        ) : null}
        {!prompt.download && !info.install ? (
          <p className="text-[11px] text-muted-foreground">
            <Trans>There is no build for this Mac. Add it as a custom formatter in Settings → Formatters.</Trans>
          </p>
        ) : null}
        <div className="flex items-center justify-end gap-1.5">
          <Button size="xs" variant="ghost" onClick={() => decline(project.id, prompt.tool)}>
            <Trans>Not now</Trans>
          </Button>
          {prompt.download ? (
            <DownloadButton tool={prompt.tool} size={prompt.download.size} buttonSize="xs" />
          ) : info.install ? (
            <Button size="xs" variant="ghost" onClick={() => clearMissing(prompt.tool)}>
              <Trans>Done</Trans>
            </Button>
          ) : (
            <Button size="xs" variant="ghost" onClick={() => openSettings('formatters')}>
              <Trans>Formatters</Trans>
            </Button>
          )}
        </div>
      </Alert>
    </div>
  )
}
