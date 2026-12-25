import { Trans, useLingui } from '@lingui/react/macro'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Progress } from '@/components/ui/progress'
import { PluginLogo } from '@/features/plugins/components/plugin-logo'
import { DESCRIPTIONS, NEEDS } from '@/features/plugins/constants'
import { downloadSize, isNeedMissing, toolsToRun } from '@/features/plugins/filter'
import { usePlugins } from '@/features/plugins/store'
import { formatSize } from '@/features/plugins/utils'
import { useTranslate } from '@/lib/i18n'
import type { PluginInfo } from '@/lib/ipc'
import { CheckIcon } from 'lucide-react'
import { plannedDownloads, toolsOf } from '../languages'
import type { LanguageState } from '../types'
import { installLanguages, tickLanguage } from '../utils'

type LanguageRowProps = { plugin: PluginInfo; state: LanguageState; isTicked: boolean }

export const LanguageRow = ({ plugin, state, isTicked }: LanguageRowProps) => {
  const { t } = useLingui()
  const translate = useTranslate()
  const status = usePlugins((store) => store.statuses[plugin.id])
  const installed = usePlugins((store) => store.installed[plugin.id])

  const { name } = plugin
  const id = `setup-language-${plugin.id}`
  const description = DESCRIPTIONS[plugin.id]
  const missing = [
    ...new Set(plugin.tools.filter((tool) => isNeedMissing(tool, status)).flatMap((tool) => tool.needs ?? []))
  ]
  const needs = missing.map((need) => NEEDS[need].name).join(', ')
  const size = downloadSize(plannedDownloads(plugin, installed, status))
  const notRun = state.kind === 'installed' ? toolsToRun(plugin, toolsOf(plugin, installed), status) : []
  const notRunText = notRun.map((tool) => tool.name).join(', ')
  const isOpen = state.kind === 'available'
  return (
    <li className='flex min-h-14 items-center gap-3 py-2.5'>
      <span className='flex size-4 shrink-0 items-center justify-center'>
        {isOpen ? (
          <Checkbox
            id={id}
            aria-describedby={`${id}-about`}
            checked={isTicked}
            onCheckedChange={(checked) => tickLanguage(plugin.id, checked === true)}
          />
        ) : state.kind === 'installed' ? (
          <CheckIcon aria-hidden className='size-3.5 text-ok' />
        ) : null}
      </span>
      <PluginLogo plugin={plugin} isInstalled={false} className='size-8' />
      <div className='flex min-w-0 flex-1 flex-col gap-0.5'>
        <label htmlFor={isOpen ? id : undefined} className='text-[13.5px] font-medium'>
          {name}
        </label>
        <div id={`${id}-about`} className='text-xs leading-4.5 text-pretty text-muted-foreground'>
          {description ? translate(description) : null}
          {needs === '' ? null : (
            <span className='text-warn'>
              {' '}
              <Trans>Some of its tools need {needs}, which was not found on this computer.</Trans>
            </span>
          )}
          {notRunText === '' ? null : (
            <span className='text-warn'>
              {' '}
              <Trans>Still missing: {notRunText}. The Plugins page shows how to get it.</Trans>
            </span>
          )}
        </div>
        {state.kind === 'failed' ? (
          <p role='alert' className='text-xs leading-5 wrap-anywhere text-destructive select-text'>
            {state.message}
          </p>
        ) : null}
      </div>
      <span role='status' className='shrink-0 text-right font-mono text-[11px] text-muted-foreground tabular-nums'>
        {state.kind === 'available' && size > 0 ? formatSize(size) : null}
        {state.kind === 'installed' ? <Trans>Installed</Trans> : null}
        {state.kind === 'unknown' ? <Trans>Not checked</Trans> : null}
        {state.kind === 'waiting' ? <Trans>Waiting</Trans> : null}
      </span>
      {state.kind === 'downloading' ? (
        <Progress value={state.percent} aria-label={t`Installing ${name}`} className='w-28' />
      ) : null}
      {state.kind === 'failed' ? (
        <Button
          variant='outline'
          size='sm'
          aria-label={t`Try to install ${name} again`}
          onClick={() => void installLanguages([plugin.id])}
        >
          <Trans>Try again</Trans>
        </Button>
      ) : null}
    </li>
  )
}
