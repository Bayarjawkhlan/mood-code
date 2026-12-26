import { Trans, useLingui } from '@lingui/react/macro'
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Spinner } from '@/components/ui/spinner'
import { PlusIcon } from 'lucide-react'

export type RemoteOption = { id: string; name: string; note?: string }

type RemotePickerProps = {
  label: string
  // What to say when the service has nothing to pick.
  empty: string
  picked: ReadonlyArray<string>
  load: () => Promise<ReadonlyArray<RemoteOption>>
  onPick: (option: RemoteOption) => void
}

export const RemotePicker = ({ label, empty, picked, load, onPick }: RemotePickerProps) => {
  const [isOpen, setIsOpen] = useState(false)

  const handlePick = (option: RemoteOption) => {
    setIsOpen(false)
    onPick(option)
  }

  return (
    <Popover open={isOpen} onOpenChange={setIsOpen}>
      <PopoverTrigger asChild>
        <Button type='button' size='sm' variant='secondary'>
          <PlusIcon data-icon='inline-start' />
          {label}
        </Button>
      </PopoverTrigger>
      <PopoverContent align='start' className='w-72 p-0'>
        <Options label={label} empty={empty} picked={picked} load={load} onPick={handlePick} />
      </PopoverContent>
    </Popover>
  )
}

type Found = { options: ReadonlyArray<RemoteOption> } | { problem: string }

// Mounted with the popover, so every opening asks the service again.
const Options = ({ label, empty, picked, load, onPick }: RemotePickerProps) => {
  const { t } = useLingui()

  const [found, setFound] = useState<Found | null>(null)
  const [ask] = useState(() => load)

  useEffect(() => {
    let isCurrent = true
    void ask()
      .then((options): Found => ({ options }))
      .catch((error: unknown): Found => ({ problem: String(error) }))
      .then((next) => {
        if (isCurrent) setFound(next)
      })
    return () => {
      isCurrent = false
    }
  }, [ask])

  if (found === null)
    return (
      <p role='status' className='flex items-center gap-2 px-3 py-2.5 text-[12.5px] text-muted-foreground'>
        <Spinner />
        <Trans>Loading…</Trans>
      </p>
    )
  if ('problem' in found)
    return (
      <p role='alert' className='px-3 py-2.5 text-[12.5px] wrap-anywhere text-bad'>
        {found.problem}
      </p>
    )
  const options = found.options.filter(({ id }) => !picked.includes(id))
  if (options.length === 0) return <p className='px-3 py-2.5 text-[12.5px] text-muted-foreground'>{empty}</p>
  return (
    <Command>
      <CommandInput aria-label={label} placeholder={t`Search`} />
      <CommandList className='max-h-64'>
        <CommandEmpty>
          <Trans>Nothing found.</Trans>
        </CommandEmpty>
        <CommandGroup>
          {options.map((option) => (
            <CommandItem key={option.id} value={option.id} keywords={[option.name]} onSelect={() => onPick(option)}>
              <span className='truncate'>{option.name}</span>
              {option.note === undefined ? null : (
                <span className='ml-auto text-[11.5px] text-muted-foreground'>{option.note}</span>
              )}
            </CommandItem>
          ))}
        </CommandGroup>
      </CommandList>
    </Command>
  )
}
