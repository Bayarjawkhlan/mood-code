import { Trans } from '@lingui/react/macro'
import { useEffect, useRef } from 'react'
import type { KeyboardEvent } from 'react'
import { FileCodeIcon } from 'lucide-react'

type DefinitionPickerProps = {
  items: ReadonlyArray<{ label: string; line: number }>
  onPick: (index: number) => void
  onClose: () => void
}

export const DefinitionPicker = ({ items, onPick, onClose }: DefinitionPickerProps) => {
  const listRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    // The tooltip is mounted into the editor only after this first render.
    const frame = requestAnimationFrame(() => listRef.current?.querySelector('button')?.focus())
    return () => cancelAnimationFrame(frame)
  }, [])

  const handleKeyDown = (event: KeyboardEvent) => {
    const buttons = [...(listRef.current?.querySelectorAll('button') ?? [])]
    const index = buttons.findIndex((button) => button === document.activeElement)
    if (event.key === 'Escape') {
      event.preventDefault()
      onClose()
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const count = buttons.length
      const next =
        index === -1 ? (event.key === 'ArrowDown' ? 0 : count - 1) : index + (event.key === 'ArrowDown' ? 1 : -1)
      buttons[(next + count) % count]?.focus()
    }
  }

  return (
    <div ref={listRef} onKeyDown={handleKeyDown} className='flex max-h-72 min-w-64 flex-col overflow-y-auto py-1'>
      <p className='px-3 py-1 text-xs text-muted-foreground'>
        <Trans>Definitions</Trans>
      </p>
      {items.map((item, index) => (
        <button
          key={`${item.label}:${item.line}`}
          type='button'
          onClick={() => onPick(index)}
          className='flex items-center gap-2 px-3 py-1 text-left text-[13px] outline-none hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent focus-visible:text-accent-foreground'
        >
          <FileCodeIcon className='size-3.5 shrink-0 text-muted-foreground' />
          <span className='min-w-0 flex-1 truncate'>{item.label}</span>
          <span className='shrink-0 font-mono text-xs text-muted-foreground'>{item.line}</span>
        </button>
      ))}
    </div>
  )
}
