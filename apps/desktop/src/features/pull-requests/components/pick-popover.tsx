import { useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { labelStyle } from '@/features/issues/utils'
import { CheckIcon, PlusIcon, Settings2Icon } from 'lucide-react'

type PickItem = { value: string; color?: string }

type PickPopoverProps = {
  label: string
  selected: ReadonlyArray<string>
  disabled: boolean
  load: () => Promise<Array<PickItem>>
  onToggle: (value: string, isPicked: boolean) => void
}

// Typed text that matches no item can be picked as is: a reviewer gh's assignee list does not know.
export const PickPopover = ({ label, selected, disabled, load, onToggle }: PickPopoverProps) => {
  const { t } = useLingui()

  const [items, setItems] = useState<Array<PickItem> | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [query, setQuery] = useState('')

  const handleOpenChange = (isOpen: boolean) => {
    if (!isOpen || items !== null) return
    load()
      .then(setItems)
      .catch((loadError: unknown) => {
        setItems([])
        setError(String(loadError))
      })
  }

  const typed = query.trim()
  const isNew = typed !== '' && !(items ?? []).some((item) => item.value.toLowerCase() === typed.toLowerCase())
  const shown = [...(items ?? [])].sort(
    (a, b) => Number(selected.includes(b.value)) - Number(selected.includes(a.value))
  )
  return (
    <Popover onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>
        <Button size='icon-xs' variant='ghost' aria-label={label} disabled={disabled}>
          <Settings2Icon />
        </Button>
      </PopoverTrigger>
      <PopoverContent align='end' className='w-64 p-0'>
        <Command className='bg-transparent'>
          <CommandInput value={query} onValueChange={setQuery} placeholder={label} />
          <CommandList className='max-h-60'>
            <CommandEmpty>{items === null ? t`Loading…` : (error ?? t`No match.`)}</CommandEmpty>
            <CommandGroup>
              {shown.map((item) => {
                const isPicked = selected.includes(item.value)
                return (
                  <CommandItem key={item.value} value={item.value} onSelect={() => onToggle(item.value, !isPicked)}>
                    {item.color ? (
                      <span
                        aria-hidden
                        style={{ backgroundColor: labelStyle(item.color).backgroundColor }}
                        className='size-2.5 shrink-0 rounded-full'
                      />
                    ) : null}
                    <span className='min-w-0 flex-1 truncate'>{item.value}</span>
                    {isPicked ? <CheckIcon className='size-3.5' /> : null}
                  </CommandItem>
                )
              })}
              {isNew ? (
                <CommandItem value={typed} onSelect={() => onToggle(typed, true)}>
                  <PlusIcon />
                  <span className='min-w-0 flex-1 truncate'>{t`Add ${typed}`}</span>
                </CommandItem>
              ) : null}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
