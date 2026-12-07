import { t } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { Trash2Icon } from 'lucide-react'
import { useState } from 'react'

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle
} from '@/components/ui/alert-dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { useSettings } from '@/features/settings/store'
import { useTranslate } from '@/lib/i18n'
import type { FormatterToolStatus } from '@/lib/ipc'

import { BUNDLED_PRETTIER_VERSION, FORMATTERS } from '../constants'
import { setFormatterEnabled, uninstallFormatter } from '../utils'
import { DownloadButton } from './download-button'
import { InstallCommand } from './install-command'

type FormatterRowProps = { status: FormatterToolStatus; onChanged: () => void }

const location = (status: FormatterToolStatus) => {
  if (status.kind === 'bundled') return t`Bundled with Mood Code`
  const path = status.path ?? ''
  switch (status.source) {
    case 'managed':
      return t`Mood Code’s copy · ${path}`
    case 'system':
      return status.path ?? t`On this Mac`
    case null:
      return null
  }
}

export const FormatterRow = ({ status, onChanged }: FormatterRowProps) => {
  const { t } = useLingui()
  const translate = useTranslate()
  const isEnabled = useSettings((state) => !state.disabledFormatters.includes(status.tool))

  const [isConfirming, setIsConfirming] = useState(false)

  const handleUninstall = async () => {
    const next = await uninstallFormatter(status.tool)
    if (next) onChanged()
  }

  const info = FORMATTERS[status.tool]
  const { name } = info
  const language = translate(info.language)
  const id = `formatter-${status.tool}`
  const version = status.kind === 'bundled' ? BUNDLED_PRETTIER_VERSION : status.version
  const found = location(status)
  const isMissing = status.kind !== 'bundled' && status.source === null
  return (
    <div className="flex flex-col gap-2 px-4 py-3">
      <div className="flex items-center gap-6">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <div className="flex items-center gap-2 text-[13px] leading-5">
            <span className="text-foreground">{language}</span>
            <span className="text-muted-foreground">·</span>
            <span className="font-medium text-foreground">{info.name}</span>
            {version ? <span className="text-xs text-muted-foreground tabular-nums">{version}</span> : null}
            {isMissing ? (
              <Badge variant="outline" className="text-[11px] text-muted-foreground">
                <Trans>Missing</Trans>
              </Badge>
            ) : (
              <Badge variant="secondary" className="text-[11px]">
                <Trans>Installed</Trans>
              </Badge>
            )}
          </div>
          <div
            id={`${id}-description`}
            className="truncate text-xs leading-4 text-muted-foreground"
            title={found ?? ''}
          >
            {info.files}
            {found ? ` · ${found}` : ''}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-3">
          {status.kind === 'download' && status.source !== 'managed' && status.download ? (
            <DownloadButton tool={status.tool} size={status.download.size} onInstalled={onChanged} />
          ) : null}
          {status.source === 'managed' ? (
            <Button variant="ghost" size="sm" onClick={() => setIsConfirming(true)}>
              <Trash2Icon data-icon="inline-start" />
              <Trans>Uninstall</Trans>
            </Button>
          ) : null}
          <Switch
            id={id}
            aria-label={t`Use ${name} for formatting`}
            aria-describedby={`${id}-description`}
            checked={isEnabled}
            onCheckedChange={(checked) => setFormatterEnabled(status.tool, checked)}
          />
        </div>
      </div>
      {isMissing && info.install ? (
        <div className="flex flex-col gap-1">
          <InstallCommand tool={status.tool} command={info.install.command} className="max-w-xl" />
          <span className="text-[11px] text-muted-foreground">{translate(info.install.note)}</span>
        </div>
      ) : null}
      {isMissing && status.kind === 'download' && !status.download ? (
        <span className="text-[11px] text-muted-foreground">
          <Trans>{name} has no build for this Mac. Add it as a custom formatter below.</Trans>
        </span>
      ) : null}
      <AlertDialog open={isConfirming} onOpenChange={setIsConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              <Trans>Uninstall {name}?</Trans>
            </AlertDialogTitle>
            <AlertDialogDescription>
              <Trans>
                Deletes Mood Code’s copy in its own data folder. A {name} installed elsewhere on this Mac is not
                touched, and {language} files use it if there is one.
              </Trans>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>
              <Trans>Cancel</Trans>
            </AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={() => void handleUninstall()}>
              <Trans>Uninstall</Trans>
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
