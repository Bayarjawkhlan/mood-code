import { Trans } from '@lingui/react/macro'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useProviders } from '@/features/models/store'
import type { ModelChoice } from '@/features/models/types'
import { AgentLogo } from '@/features/threads/components/agent-logo'
import { canBeReadOnly, usualChoice } from '../helpers'

const AUTO = 'auto'

type ReaderSelectProps = {
  id?: string
  value: ModelChoice | null
  onChange: (choice: ModelChoice | null) => void
  // Offered where the choice can be left to Mood Code.
  auto?: string
}

export const ReaderSelect = ({ id, value, onChange, auto }: ReaderSelectProps) => {
  const instances = useProviders((state) => state.instances)

  const able = instances.filter((instance) => instance.enabled && canBeReadOnly(instance.kind))
  const picked = able.find((instance) => instance.id === value?.instanceId)?.id
  const handleChange = (next: string) => {
    const instance = able.find((candidate) => candidate.id === next)
    onChange(instance ? usualChoice(instance) : null)
  }
  return (
    <Select value={picked ?? (auto === undefined ? '' : AUTO)} onValueChange={handleChange}>
      <SelectTrigger id={id} size='sm' className='max-w-full text-[13px]'>
        <SelectValue placeholder={<Trans>Pick an agent</Trans>} />
      </SelectTrigger>
      <SelectContent position='popper' align='start'>
        <SelectGroup>
          {auto === undefined ? null : (
            <SelectItem value={AUTO} className='text-[13px]'>
              {auto}
            </SelectItem>
          )}
          {able.map((instance) => (
            <SelectItem key={instance.id} value={instance.id} className='text-[13px]'>
              <AgentLogo agent={instance.kind} icon={instance.icon} />
              {instance.displayName}
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  )
}
