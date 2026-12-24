import { useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import type { LinearTeam } from '@/lib/ipc'
import { CheckIcon, ChevronDownIcon } from 'lucide-react'

type TeamSelectProps = { teams: ReadonlyArray<LinearTeam>; value: LinearTeam; onChange: (teamId: string) => void }

export const TeamSelect = ({ teams, value, onChange }: TeamSelectProps) => {
  const { t } = useLingui()
  const [isOpen, setIsOpen] = useState(false)

  const handlePick = (teamId: string) => {
    setIsOpen(false)
    onChange(teamId)
  }

  const { name } = value
  return (
    <Popover open={isOpen} onOpenChange={setIsOpen}>
      <PopoverTrigger asChild>
        <Button size='sm' variant='outline' aria-label={t`Team: ${name}`} className='max-w-60'>
          <span className='truncate'>{name}</span>
          <ChevronDownIcon data-icon='inline-end' />
        </Button>
      </PopoverTrigger>
      <PopoverContent align='start' className='w-64 p-0'>
        <Command>
          <CommandInput placeholder={t`Find a team`} />
          <CommandList className='max-h-64 p-1'>
            <CommandEmpty>{t`No team with that name`}</CommandEmpty>
            {teams.map((team) => (
              <CommandItem
                key={team.id}
                value={`${team.name} ${team.key} ${team.id}`}
                onSelect={() => handlePick(team.id)}
                className='text-[13px]'
              >
                <span className='min-w-0 flex-1 truncate'>{team.name}</span>
                <span className='font-mono text-[11px] text-muted-foreground'>{team.key}</span>
                {team.id === value.id ? <CheckIcon className='size-3.5' /> : null}
              </CommandItem>
            ))}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
