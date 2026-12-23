import { Trans, useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import type { KeyboardEvent, ReactNode } from 'react'
import { Command, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'

const MAX_ITEMS = 200

export type CrumbItem = { id: string; label: string; icon: ReactNode; isHere: boolean; onChoose: () => void }

type CrumbListProps = {
  label: string
  // Null while they load.
  items: ReadonlyArray<CrumbItem> | null
  error?: string
  isStep?: (id: string) => boolean
  onChosen: (action: () => void) => void
}

export const CrumbList = ({ label, items, error, isStep, onChosen }: CrumbListProps) => {
  const [text, setText] = useState('')
  const [selected, setSelected] = useState<string | null>(null)

  const wanted = text.trim().toLowerCase()
  const matching = items?.filter((item) => item.label.toLowerCase().includes(wanted)) ?? []
  const shown = matching.slice(0, MAX_ITEMS)
  const left = matching.length - shown.length
  const here = shown.find((item) => item.isHere) ?? shown[0]
  const isListed = shown.some((item) => item.id === selected)

  const handleSelect = (item: CrumbItem) => {
    setText('')
    setSelected(null)
    if (isStep?.(item.id)) item.onChoose()
    else onChosen(item.onChoose)
  }

  return (
    <Command
      shouldFilter={false}
      value={(isListed ? selected : here?.id) ?? ''}
      onValueChange={setSelected}
      className='bg-transparent'
    >
      <CommandInput aria-label={label} placeholder={label} value={text} onValueChange={setText} />
      <CommandList className='max-h-80'>
        {shown.length > 0 ? (
          <CommandGroup>
            {shown.map((item) => (
              <CommandItem key={item.id} value={item.id} data-checked={item.isHere} onSelect={() => handleSelect(item)}>
                {item.icon}
                <span className='min-w-0 flex-1 truncate'>{item.label}</span>
              </CommandItem>
            ))}
          </CommandGroup>
        ) : (
          <p role='status' className='px-4 py-5 text-center text-[12px] text-muted-foreground'>
            {error ?? (items === null ? <Trans>Loading…</Trans> : <Trans>Nothing found.</Trans>)}
          </p>
        )}
        {left > 0 ? (
          <p className='px-3 pb-2 text-xs text-muted-foreground'>
            <Trans>Type more to see the rest.</Trans>
          </p>
        ) : null}
      </CommandList>
    </Command>
  )
}

type CrumbMenuProps = {
  label: string
  icon?: ReactNode
  children: (onChosen: (action: () => void) => void) => ReactNode
}

export const CrumbMenu = ({ label, icon, children }: CrumbMenuProps) => {
  const { t } = useLingui()
  // What was chosen runs once the menu is gone, which would otherwise hand the focus back to its button.
  const [chosen, setChosen] = useState<{ action: () => void } | null>(null)
  const [isOpen, setIsOpen] = useState(false)

  const handleChosen = (action: () => void) => {
    setChosen({ action })
    setIsOpen(false)
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    const crumbs = [...(event.currentTarget.closest('nav')?.querySelectorAll('button') ?? [])]
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key]
    const next = step === undefined ? undefined : crumbs[crumbs.indexOf(event.currentTarget) + step]
    if (!next) return
    event.preventDefault()
    next.focus()
  }

  return (
    <Popover open={isOpen} onOpenChange={setIsOpen}>
      <PopoverTrigger asChild>
        <button
          type='button'
          title={label}
          aria-label={label === '…' ? t`More symbols` : label}
          onKeyDown={handleKeyDown}
          className='flex h-5 max-w-56 shrink-0 items-center gap-1 rounded-[3px] px-1 focus-ring hover:bg-accent hover:text-foreground aria-expanded:bg-accent aria-expanded:text-foreground'
        >
          {icon}
          <span className='min-w-0 truncate'>{label}</span>
        </button>
      </PopoverTrigger>
      <PopoverContent
        align='start'
        className='w-72 p-0'
        onCloseAutoFocus={(event) => {
          if (!chosen) return
          event.preventDefault()
          setChosen(null)
          chosen.action()
        }}
      >
        {children(handleChosen)}
      </PopoverContent>
    </Popover>
  )
}
