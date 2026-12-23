import { Trans, useLingui } from '@lingui/react/macro'
import { useEffect, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { Spinner } from '@/components/ui/spinner'
import { cn } from '@/lib/utils'
import type { RenameTarget } from '../rename'

type RenameFieldProps = {
  word: string
  prepare: (signal: AbortSignal) => Promise<RenameTarget>
  onSubmit: (from: string, to: string, signal: AbortSignal) => Promise<string | null>
  onRefuse: (reason: string) => void
  onClose: (hasFocus: boolean) => void
}

export const RenameField = ({ word, prepare, onSubmit, onRefuse, onClose }: RenameFieldProps) => {
  const { t } = useLingui()
  const inputRef = useRef<HTMLInputElement>(null)
  const lifeRef = useRef<AbortController | null>(null)
  const [from, setFrom] = useState(word)
  const [name, setName] = useState(word)
  const [error, setError] = useState<string | null>(null)
  const [isBusy, setIsBusy] = useState(false)

  useEffect(() => {
    // Closing the field gives up whatever still runs, so a late answer changes nothing.
    const life = new AbortController()
    lifeRef.current = life
    // The tooltip is mounted into the editor only after this first render.
    const frame = requestAnimationFrame(() => {
      inputRef.current?.focus()
      inputRef.current?.select()
    })
    const check = async () => {
      // A server that cannot say beforehand still says so when it is asked to rename.
      const target = await prepare(life.signal).catch(() => ({ name: word }))
      if (life.signal.aborted) return
      if ('reason' in target) {
        onRefuse(target.reason)
        return
      }
      setFrom(target.name)
      setName((now) => (now === word ? target.name : now))
    }
    void check()
    return () => {
      cancelAnimationFrame(frame)
      life.abort()
    }
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- asked once, for the place the field was opened at
  }, [])

  const handleSubmit = async () => {
    const life = lifeRef.current
    const next = name.trim()
    if (isBusy || !life || next === '') return
    if (next === from) {
      onClose(true)
      return
    }
    setError(null)
    setIsBusy(true)
    const failure = await onSubmit(from, next, life.signal)
    if (life.signal.aborted) return
    setIsBusy(false)
    setError(failure)
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    event.stopPropagation()
    if (event.nativeEvent.isComposing || event.keyCode === 229) return
    if (event.key === 'Enter') {
      event.preventDefault()
      void handleSubmit()
    } else if (event.key === 'Escape') {
      event.preventDefault()
      onClose(true)
    }
  }

  return (
    <div className='flex w-72 flex-col gap-1 p-1.5 text-[12px]'>
      <div className='flex items-center gap-1.5'>
        <input
          ref={inputRef}
          value={name}
          readOnly={isBusy}
          spellCheck={false}
          autoComplete='off'
          autoCapitalize='off'
          autoCorrect='off'
          aria-label={t`New name for ${from}`}
          aria-invalid={error !== null}
          aria-describedby='rename-note'
          onChange={(event) => {
            setName(event.target.value)
            setError(null)
          }}
          onKeyDown={handleKeyDown}
          onBlur={() => {
            // Leaving the window is no answer, and an error stays to be read.
            if (document.hasFocus() && !isBusy && error === null) onClose(false)
          }}
          className={cn('h-6 min-w-0 flex-1 input-field px-1.5 font-mono text-[13px]', error && 'border-destructive')}
        />
        {isBusy ? <Spinner className='size-3' /> : null}
      </div>
      <p
        id='rename-note'
        role={error ? 'alert' : undefined}
        className={cn('px-0.5 break-words', error ? 'text-destructive' : 'text-muted-foreground')}
      >
        {error ?? <Trans>Enter to rename, Esc to cancel</Trans>}
      </p>
    </div>
  )
}
