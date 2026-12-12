import { Trans, useLingui } from '@lingui/react/macro'
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import { Switch } from '@/components/ui/switch'
import { useTranslate } from '@/lib/i18n'
import { ipc } from '@/lib/ipc'
import type { HookTest, OffHook } from '@/lib/ipc'
import { cn } from '@/lib/utils'
import { PlayIcon } from 'lucide-react'
import { EVENT_MEANINGS } from '../constants'
import { offCommand, removeHook, restoreHook, updateHook } from '../hooks-form'
import type { FormFormat, HookRow } from '../hooks-form'
import { useHub } from '../store'
import { errorText, saveHubFile } from '../utils'

type TestState = HookTest | 'running' | { error: string }

const TestResult = ({ state }: { state: TestState | undefined }) => {
  if (state === undefined) return null
  if (state === 'running') {
    return (
      <div className='flex items-center gap-2 text-[12px] text-muted-foreground'>
        <Spinner className='size-3' />
        <Trans>Running…</Trans>
      </div>
    )
  }
  if ('error' in state) return <p className='text-[12px] text-bad'>{state.error}</p>
  const code = state.exitCode
  return (
    <div className='flex flex-col gap-1'>
      <span className={cn('font-mono text-[11.5px]', code === 0 ? 'text-ok' : 'text-bad')}>
        {state.timedOut ? <Trans>Timed out</Trans> : <Trans>Exit code {code}</Trans>}
      </span>
      {state.output.trim() !== '' ? (
        <pre className='max-h-40 overflow-auto rounded-sm border border-line bg-panel px-2 py-1 font-mono text-[11.5px] whitespace-pre-wrap'>
          {state.output}
        </pre>
      ) : null}
    </div>
  )
}

const EventName = ({ event }: { event: string }) => {
  const translate = useTranslate()
  const meaning = EVENT_MEANINGS[event]
  return (
    <div className='flex items-baseline gap-2'>
      <span className='font-mono text-[13px] font-medium'>{event}</span>
      {meaning ? <span className='text-[12px] text-muted-foreground'>{translate(meaning)}</span> : null}
    </div>
  )
}

type HookFormProps = { path: string; format: FormFormat; rows: ReadonlyArray<HookRow> }

export const HookForm = ({ path, format, rows }: HookFormProps) => {
  const { t } = useLingui()
  const draft = useHub((state) => state.draft)
  const setDraft = useHub((state) => state.setDraft)

  const [off, setOff] = useState<Array<OffHook>>([])
  const [tests, setTests] = useState<Record<string, TestState>>({})

  useEffect(() => {
    let isCurrent = true
    setTests({})
    ipc
      .hubHooksOff(path)
      .then((saved) => {
        if (isCurrent) setOff(saved)
      })
      .catch((error: unknown) => console.error('Could not read the hooks that are off', error))
    return () => {
      isCurrent = false
    }
  }, [path])

  const saveWithOff = async (text: string, next: Array<OffHook>) => {
    setOff(next)
    setDraft(text)
    if (await saveHubFile()) await ipc.hubHooksOffSet(path, next).catch((error: unknown) => console.error(error))
  }

  const handleTurnOff = (row: HookRow) => {
    const removed = removeHook(draft, row.locator)
    if (!removed) return
    void saveWithOff(removed.text, [...off, { id: crypto.randomUUID(), event: row.event, entry: removed.entry }])
  }

  const handleTurnOn = (hook: OffHook) => {
    const text = restoreHook(draft, format, hook.event, hook.entry)
    void saveWithOff(
      text,
      off.filter((other) => other.id !== hook.id)
    )
  }

  const handleTest = async (id: string, command: string, event: string, timeout: number | null) => {
    setTests((current) => ({ ...current, [id]: 'running' }))
    try {
      const result = await ipc.hubHookTest(command, event, timeout)
      setTests((current) => ({ ...current, [id]: result }))
    } catch (error) {
      setTests((current) => ({ ...current, [id]: { error: errorText(error) } }))
    }
  }

  if (rows.length === 0 && off.length === 0) {
    return (
      <div className='flex flex-1 items-center justify-center p-8 text-center text-[13px] text-muted-foreground'>
        <Trans>No hooks in this file yet. Add one with Add hook.</Trans>
      </div>
    )
  }

  return (
    <ul className='min-h-0 flex-1 overflow-y-auto'>
      {rows.map((row) => {
        const { event: eventName, timeout: seconds, matcher } = row
        return (
          <li key={row.id} className='flex flex-col gap-2 border-b border-line px-5 py-3'>
            <div className='flex items-center gap-3'>
              <div className='flex min-w-0 flex-1 flex-col gap-1.5'>
                <EventName event={row.event} />
                <Input
                  value={row.command}
                  onChange={(event) => setDraft(updateHook(draft, row.locator, { command: event.target.value }))}
                  aria-label={t`Command for ${eventName}`}
                  spellCheck={false}
                  autoComplete='off'
                  className='h-8 font-mono text-[12px] md:text-[12px]'
                />
              </div>
              <div className='flex shrink-0 flex-col items-end gap-1.5 pt-5'>
                <div className='flex items-center gap-3'>
                  <span className='font-mono text-[11.5px] text-muted-foreground'>
                    {seconds === null ? <Trans>no timeout</Trans> : <Trans>timeout {seconds}s</Trans>}
                  </span>
                  {matcher ? (
                    <span className='font-mono text-[11.5px] text-muted-foreground'>
                      <Trans>matches {matcher}</Trans>
                    </span>
                  ) : null}
                  <Button
                    size='xs'
                    variant='ghost'
                    disabled={tests[row.id] === 'running'}
                    onClick={() => void handleTest(row.id, row.command, row.event, row.timeout)}
                  >
                    <PlayIcon />
                    <Trans>Test</Trans>
                  </Button>
                  <Switch checked onCheckedChange={() => handleTurnOff(row)} aria-label={t`Turn off this hook`} />
                </div>
              </div>
            </div>
            <TestResult state={tests[row.id]} />
          </li>
        )
      })}
      {off.map((hook) => {
        const command = offCommand(format, hook.entry)
        return (
          <li key={hook.id} className='flex items-center gap-3 border-b border-line px-5 py-3 opacity-60'>
            <div className='flex min-w-0 flex-1 flex-col gap-1.5'>
              <EventName event={hook.event} />
              <span className='truncate font-mono text-[12px] text-fg2'>{command}</span>
            </div>
            <span className='font-mono text-[11.5px] text-muted-foreground'>
              <Trans>off · kept by Mood Code</Trans>
            </span>
            <Switch checked={false} onCheckedChange={() => handleTurnOn(hook)} aria-label={t`Turn on this hook`} />
          </li>
        )
      })}
    </ul>
  )
}
