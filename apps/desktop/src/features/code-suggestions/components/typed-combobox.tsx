import { Trans } from '@lingui/react/macro'
import { useState } from 'react'
import type { ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { Command, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { ChevronDownIcon } from 'lucide-react'

type TypedComboboxProps = {
  id: string
  value: string
  options: ReadonlyArray<string>
  emptyLabel: string
  canClear?: boolean
  searchLabel: string
  note?: ReactNode
  onOpen?: () => void
  onChange: (value: string) => void
}

export const TypedCombobox = ({
  id,
  value,
  options,
  emptyLabel,
  canClear = false,
  searchLabel,
  note,
  onOpen,
  onChange
}: TypedComboboxProps) => {
  const [isOpen, setOpen] = useState(false)
  const [search, setSearch] = useState('')

  const handleOpenChange = (open: boolean) => {
    setOpen(open)
    setSearch('')
    if (open) onOpen?.()
  }

  const handlePick = (next: string) => {
    onChange(next)
    handleOpenChange(false)
  }

  const typed = search.trim()
  // The value in use stays in the list although the provider may not name it.
  const known = value === '' || options.includes(value) ? options : [value, ...options]
  const listed = known.filter((option) => option.toLowerCase().includes(typed.toLowerCase()))
  return (
    <Popover open={isOpen} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>
        <Button
          id={id}
          aria-labelledby={`${id}-label ${id}`}
          variant='outline'
          role='combobox'
          aria-expanded={isOpen}
          className='w-full justify-between text-[13px] font-normal'
        >
          <span className={value === '' ? 'truncate text-muted-foreground' : 'truncate font-mono'}>
            {value === '' ? emptyLabel : value}
          </span>
          <ChevronDownIcon className='size-4 text-muted-foreground' />
        </Button>
      </PopoverTrigger>
      <PopoverContent align='start' className='w-(--radix-popover-trigger-width) p-0'>
        {/* Filtered here: cmdk would put the typed text before every match, where Enter takes it. */}
        <Command shouldFilter={false}>
          <CommandInput value={search} onValueChange={setSearch} aria-label={searchLabel} placeholder={searchLabel} />
          <CommandList className='max-h-72'>
            {note ? <p className='px-3 pt-2 text-xs leading-5 wrap-anywhere text-muted-foreground'>{note}</p> : null}
            <CommandGroup>
              {canClear && typed === '' ? (
                <CommandItem value={emptyLabel} data-checked={value === ''} onSelect={() => handlePick('')}>
                  {emptyLabel}
                </CommandItem>
              ) : null}
              {listed.map((option) => (
                <CommandItem
                  key={option}
                  value={option}
                  data-checked={option === value}
                  onSelect={() => handlePick(option)}
                >
                  <span className='truncate font-mono'>{option}</span>
                </CommandItem>
              ))}
              {typed !== '' && !known.includes(typed) ? (
                <CommandItem value={`use ${typed}`} onSelect={() => handlePick(typed)}>
                  <Trans>Use “{typed}”</Trans>
                </CommandItem>
              ) : null}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
