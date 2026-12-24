import { useRef } from 'react'
import type { KeyboardEvent, ReactNode, Ref } from 'react'
import { InputGroup, InputGroupAddon, InputGroupTextarea } from '@/components/ui/input-group'
import { cn } from '@/lib/utils'

const MAX_LINES = 6

type SearchFieldProps = {
  value: string
  label: string
  placeholder: string
  onChange: (value: string) => void
  onSubmit?: (isBackwards: boolean) => void
  history?: ReadonlyArray<string>
  // The id of the message that says what is wrong with the text.
  problemId?: string | null
  inputRef?: Ref<HTMLTextAreaElement>
  isDisabled?: boolean
  // ⇧Enter submits backwards instead of adding a line; ⌃Enter always adds one.
  isOneLine?: boolean
  children?: ReactNode
  className?: string
}

export const SearchField = ({
  value,
  label,
  placeholder,
  onChange,
  onSubmit,
  history = [],
  problemId = null,
  inputRef,
  isDisabled,
  isOneLine,
  children,
  className
}: SearchFieldProps) => {
  // Where Up and Down are in the history, and the text to come back to.
  const walkRef = useRef<{ at: number; draft: string } | null>(null)

  const handleHistory = (event: KeyboardEvent<HTMLTextAreaElement>, step: -1 | 1) => {
    const input = event.currentTarget
    const isAtEdge =
      step === -1
        ? !value.slice(0, input.selectionStart).includes('\n')
        : !value.slice(input.selectionEnd).includes('\n')
    if (!isAtEdge) return
    const walk = walkRef.current ?? { at: history.length, draft: value }
    const at = walk.at + step
    if (at < 0 || at > history.length || (step === 1 && walkRef.current === null)) return
    event.preventDefault()
    walkRef.current = at === history.length ? null : { ...walk, at }
    onChange(at === history.length ? walk.draft : (history[at] ?? ''))
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    // Enter and the arrows belong to an input method while it composes.
    if (event.nativeEvent.isComposing || event.keyCode === 229) return
    const isPlain = !event.metaKey && !event.altKey && !event.ctrlKey && !event.shiftKey
    if (event.key === 'Enter') {
      if (event.ctrlKey) {
        event.preventDefault()
        event.currentTarget.setRangeText(
          '\n',
          event.currentTarget.selectionStart,
          event.currentTarget.selectionEnd,
          'end'
        )
        onChange(event.currentTarget.value)
      } else if (isPlain || (event.shiftKey && isOneLine)) {
        event.preventDefault()
        onSubmit?.(event.shiftKey)
      }
      return
    }
    if (event.key === 'ArrowUp' && isPlain) handleHistory(event, -1)
    if (event.key === 'ArrowDown' && isPlain) handleHistory(event, 1)
  }

  const lines = Math.min(value.split('\n').length, MAX_LINES)
  return (
    <InputGroup className={cn('min-h-7 flex-1 items-start', className)}>
      <InputGroupTextarea
        ref={inputRef}
        value={value}
        rows={lines}
        wrap='off'
        disabled={isDisabled}
        aria-label={label}
        aria-invalid={problemId !== null}
        aria-describedby={problemId ?? undefined}
        placeholder={placeholder}
        spellCheck={false}
        autoComplete='off'
        autoCapitalize='off'
        autoCorrect='off'
        onChange={(event) => {
          walkRef.current = null
          onChange(event.target.value)
        }}
        onKeyDown={handleKeyDown}
        className='min-h-0 [scrollbar-width:none] overflow-x-auto px-2 py-1 text-[13px] leading-5 whitespace-pre'
      />
      {children ? (
        <InputGroupAddon align='inline-end' className='h-[26px] gap-0.5 self-start py-0 pr-1!'>
          {children}
        </InputGroupAddon>
      ) : null}
    </InputGroup>
  )
}
