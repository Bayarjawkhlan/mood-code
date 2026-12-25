import { Trans, useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Spinner } from '@/components/ui/spinner'
import { useSettings } from '@/features/settings/store'
import { ipc } from '@/lib/ipc'
import type { SuggestionAnswer, SuggestionKey, SuggestionModels, SuggestionProvider } from '@/lib/ipc'
import { cn } from '@/lib/utils'
import { EFFORTS, PROVIDERS } from '../constants'
import { addressFor, destinationOf, savedSetupOf, setupOf } from '../setup'
import { useCodeSuggestions } from '../store'
import type { SavedSetup } from '../types'
import { failureDetail, failureText, heldBackText, secondsText } from '../utils'
import { AddressField } from './address-field'
import { KeyField } from './key-field'
import { TypedCombobox } from './typed-combobox'

type ProviderProps = { provider: SuggestionProvider }

const useSavedSetup = (provider: SuggestionProvider) => {
  const setups = useSettings((state) => state.codeSuggestionSetups)
  const update = useSettings((state) => state.update)

  const setup = savedSetupOf({ codeSuggestionProvider: provider, codeSuggestionSetups: setups }, provider)
  const change = (patch: Partial<SavedSetup>) =>
    update({ codeSuggestionSetups: { ...setups, [provider]: { ...setup, ...patch } } })
  return { setup, change }
}

const ModelField = ({ provider }: ProviderProps) => {
  const { t } = useLingui()
  const { setup, change } = useSavedSetup(provider)

  const [list, setList] = useState<SuggestionModels | { type: 'loading' }>({ type: 'loading' })

  // Asked each time it opens, as the key and the address may be new.
  const handleOpen = () => {
    setList((current) => (current.type === 'models' ? current : { type: 'loading' }))
    ipc
      .codeSuggestionModels(provider, addressFor(provider, setup.address))
      .then(setList, (error: unknown) =>
        setList({ type: 'failed', failure: { type: 'refused', message: String(error) } })
      )
  }

  const noteOf = () => {
    switch (list.type) {
      case 'loading':
        return t`Loading the models…`
      case 'models':
        return list.models.length === 0 ? t`The provider names no models. Type the name of one.` : null
      case 'failed': {
        const reason = [failureText(list.failure, provider), failureDetail(list.failure)].filter(Boolean).join(' ')
        return t`${reason} You can type the name of a model.`
      }
    }
  }

  return (
    <div className='flex min-w-0 flex-1 basis-56 flex-col gap-1.5'>
      <Label id='suggestion-model-label' htmlFor='suggestion-model' className='text-[13px]'>
        <Trans>Model</Trans>
      </Label>
      <TypedCombobox
        id='suggestion-model'
        value={setup.model}
        options={list.type === 'models' ? list.models : []}
        emptyLabel={t`Pick or type a model`}
        searchLabel={t`Search or type a model`}
        note={noteOf()}
        onOpen={handleOpen}
        onChange={(model) => change({ model })}
      />
    </div>
  )
}

const EffortField = ({ provider }: ProviderProps) => {
  const { t } = useLingui()
  const { setup, change } = useSavedSetup(provider)

  return (
    <div className='flex min-w-0 flex-1 basis-40 flex-col gap-1.5'>
      <Label id='suggestion-effort-label' htmlFor='suggestion-effort' className='text-[13px]'>
        <Trans>Effort</Trans>
      </Label>
      <TypedCombobox
        id='suggestion-effort'
        value={setup.effort}
        options={EFFORTS}
        emptyLabel={t`The model’s own`}
        canClear
        searchLabel={t`Pick or type an effort`}
        onChange={(effort) => change({ effort })}
      />
    </div>
  )
}

const DestinationLine = ({ provider }: ProviderProps) => {
  const { setup } = useSavedSetup(provider)
  const destination = destinationOf(provider, setup)

  if (!destination) return null

  const { host, isHere } = destination
  return (
    <p className='text-xs leading-5 text-muted-foreground'>
      {isHere ? (
        <Trans>The code around your cursor stays on this computer.</Trans>
      ) : (
        <Trans>The code around your cursor goes to {host}.</Trans>
      )}
    </p>
  )
}

const TestResult = ({ provider, answer }: ProviderProps & { answer: SuggestionAnswer | string }) => {
  if (typeof answer === 'string') return answer
  switch (answer.type) {
    case 'text': {
      const time = secondsText(answer.ms)
      return <Trans>It works. The answer took {time}.</Trans>
    }
    case 'nothing': {
      const time = secondsText(answer.ms)
      return <Trans>It answered in {time}, but without any code. A model made for code may do better.</Trans>
    }
    case 'heldBack':
      return heldBackText(answer.why)
    case 'cancelled':
      return null
    case 'failed':
      return [failureText(answer.failure, provider), failureDetail(answer.failure)].filter(Boolean).join(' ')
  }
}

type TestedSetup = {
  setup: string
  keys: ReadonlyArray<SuggestionKey> | null
  answer: SuggestionAnswer | string
}

const TestRow = ({ provider }: ProviderProps) => {
  const setup = useSettings((state) => JSON.stringify(setupOf(state)))
  const keys = useCodeSuggestions((state) => state.keys)

  const [isTesting, setTesting] = useState(false)
  // Shown only as long as it is about the setup and the keys there are now.
  const [result, setResult] = useState<TestedSetup | null>(null)

  const handleTest = async () => {
    const tested = setupOf(useSettings.getState())
    if (!tested) return
    setTesting(true)
    setResult(null)
    const answer = await ipc.codeSuggestionTest(tested).catch(String)
    setTesting(false)
    setResult({ setup, keys, answer })
  }

  const isFailure = result !== null && (typeof result.answer === 'string' || result.answer.type === 'failed')
  return (
    <div className='flex flex-wrap items-center gap-x-3 gap-y-2'>
      <Button size='sm' variant='outline' disabled={isTesting || setup === 'null'} onClick={() => void handleTest()}>
        {isTesting ? <Spinner /> : null}
        <Trans>Test</Trans>
      </Button>
      <p
        role='status'
        className={cn(
          'min-w-0 flex-1 basis-60 text-xs leading-5 wrap-anywhere select-text',
          isFailure ? 'text-destructive' : 'text-muted-foreground'
        )}
      >
        {result?.setup === setup && result.keys === keys ? (
          <TestResult provider={provider} answer={result.answer} />
        ) : null}
      </p>
    </div>
  )
}

const ProviderSetup = ({ provider }: ProviderProps) => {
  const { setup, change } = useSavedSetup(provider)

  const { origin, key } = PROVIDERS[provider]
  return (
    <div className='flex w-full max-w-xl flex-col gap-4'>
      {origin === null ? (
        <AddressField
          id='suggestion-address'
          provider={provider}
          address={setup.address}
          onChange={(address) => change({ address })}
        />
      ) : null}
      {key === 'none' ? null : <KeyField id='suggestion-key' provider={provider} address={setup.address} />}
      <div className='flex flex-wrap gap-4'>
        <ModelField provider={provider} />
        <EffortField provider={provider} />
      </div>
      <TestRow provider={provider} />
      <DestinationLine provider={provider} />
    </div>
  )
}

type SetupEditorProps = { id: string; describedBy: string }

export const SetupEditor = ({ id, describedBy }: SetupEditorProps) => {
  const provider = useSettings((state) => state.codeSuggestionProvider)

  if (provider === null) return null

  // The React key starts the fields over for another provider, so an API key typed for one never goes to the next.
  return (
    <div id={id} role='group' aria-labelledby={`${id}-label`} aria-describedby={describedBy} className='w-full'>
      <ProviderSetup key={provider} provider={provider} />
    </div>
  )
}
