import { Trans, useLingui } from '@lingui/react/macro'
import { useId } from 'react'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { useSettings, useSettingsPage } from '@/features/settings/store'
import type { SuggestionProvider } from '@/lib/ipc'
import { SLOW_MS } from '../constants'
import { savedSetupOf } from '../setup'
import { useCodeSuggestions } from '../store'
import type { Health, OffReason } from '../types'
import { failureDetail, failureText, heldBackText, providerName, secondsText } from '../utils'

const OffLine = ({ reason }: { reason: OffReason }) => {
  switch (reason) {
    case 'everywhere':
      return <Trans>Switched off. No code is sent.</Trans>
    case 'project':
      return <Trans>Switched off for this project in its Project settings.</Trans>
    case 'large':
      return <Trans>Not available in a file this large.</Trans>
  }
}

type StateLineProps = { provider: SuggestionProvider; health: Health; path: string }

const StateLine = ({ provider, health, path }: StateLineProps) => {
  const isAutomatic = useSettings((state) => state.codeSuggestionsAutomatic)

  const { outcome } = health
  if (outcome?.type === 'failed') {
    const detail = failureDetail(outcome.failure)
    return (
      <>
        <span>{failureText(outcome.failure, provider)}</span>
        {detail === null ? null : <span className='wrap-anywhere text-muted-foreground select-text'>{detail}</span>}
        {health.isStopped ? (
          <span className='text-muted-foreground'>
            <Trans>Mood Code does not ask by itself until the setup or the key changes.</Trans>
          </span>
        ) : null}
        {outcome.failure.type === 'tooMany' ? (
          <span className='text-muted-foreground'>
            <Trans>Mood Code waits a minute before it asks by itself again.</Trans>
          </span>
        ) : null}
      </>
    )
  }
  if (outcome?.type === 'heldBack' && outcome.path === path) return heldBackText(outcome.why)
  if (outcome?.type === 'tooLate') {
    const time = secondsText(outcome.ms)
    return (
      <Trans>Slow: after {time} there was no answer yet, and you went on. A faster model or less effort helps.</Trans>
    )
  }
  if (outcome?.type === 'answered' && outcome.ms > SLOW_MS)
    return <Trans>The last answer was slow. A faster model or less effort helps.</Trans>
  return isAutomatic ? <Trans>Suggests while you type.</Trans> : <Trans>Suggests when you press its shortcut.</Trans>
}

type BarDetailsProps = { provider: SuggestionProvider; path: string; off: OffReason | null }

export const BarDetails = ({ provider, path, off }: BarDetailsProps) => {
  const { t } = useLingui()
  const isOn = useSettings((state) => state.codeSuggestions)
  const setup = useSettings((state) => savedSetupOf(state, provider))
  const update = useSettings((state) => state.update)
  const health = useCodeSuggestions((state) => state.health)
  const id = useId()

  const time = health.lastMs === null ? null : secondsText(health.lastMs)
  const { model, effort } = setup
  const modelText = effort === '' ? model : t`${model}, effort ${effort}`
  return (
    <div className='flex flex-col gap-3 text-[13px]'>
      <div className='flex items-center justify-between gap-3'>
        <Label htmlFor={id} className='text-[13px] font-medium'>
          <Trans>AI suggestions</Trans>
        </Label>
        <Switch id={id} checked={isOn} onCheckedChange={(codeSuggestions) => update({ codeSuggestions })} />
      </div>
      <p role='status' className='flex flex-col gap-1 leading-5 text-pretty'>
        {off === null ? <StateLine provider={provider} health={health} path={path} /> : <OffLine reason={off} />}
      </p>
      <div className='flex flex-col text-xs leading-5 text-muted-foreground'>
        <span className='wrap-anywhere'>
          {providerName(provider)}: {modelText}
        </span>
        {time === null ? null : (
          <span className='tabular-nums'>
            <Trans>Last answer: {time}</Trans>
          </span>
        )}
      </div>
      <Button
        variant='ghost'
        size='sm'
        className='-ml-2 self-start text-[13px]'
        onClick={() => useSettingsPage.getState().open('editor')}
      >
        <Trans>Open settings</Trans>
      </Button>
    </div>
  )
}
