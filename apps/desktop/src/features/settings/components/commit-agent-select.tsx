import { Trans } from '@lingui/react/macro'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useProviders } from '@/features/models/store'
import { AgentLogo } from '@/features/threads/components/agent-logo'
import { COMMIT_AGENT_OPTIONS } from '../constants'
import { useSettings } from '../store'
import { commitInstanceOf } from '../utils'

const DEFAULT = 'default'

type CommitAgentSelectProps = { id: string; describedBy: string }

export const CommitAgentSelect = ({ id, describedBy }: CommitAgentSelectProps) => {
  const commitAgent = useSettings((state) => state.commitAgent)
  const commitInstance = useSettings((state) => state.commitInstance)
  const update = useSettings((state) => state.update)
  const instances = useProviders((state) => state.instances)

  const handleChange = (value: string) => {
    const instance = instances.find((candidate) => candidate.id === value)
    if (!instance || (instance.kind !== 'claude' && instance.kind !== 'codex')) {
      update({ commitAgent: DEFAULT, commitInstance: '', commitModel: '' })
      return
    }
    update({ commitAgent: instance.kind, commitInstance: instance.id, commitModel: '' })
  }

  const kinds = COMMIT_AGENT_OPTIONS.filter((option) => option.id !== DEFAULT)
  const shown =
    commitAgent === DEFAULT ? DEFAULT : (commitInstanceOf(commitAgent, commitInstance, instances)?.id ?? DEFAULT)
  return (
    <Select value={shown} onValueChange={handleChange}>
      <SelectTrigger id={id} aria-describedby={describedBy} className='w-52 text-[13px]'>
        <SelectValue />
      </SelectTrigger>
      <SelectContent position='popper' align='end'>
        <SelectGroup>
          <SelectItem value={DEFAULT} className='text-[13px]'>
            <Trans>Default agent</Trans>
          </SelectItem>
          {kinds.flatMap((kind) =>
            instances
              .filter((instance) => instance.kind === kind.id && instance.enabled)
              .map((instance) => (
                <SelectItem key={instance.id} value={instance.id} className='text-[13px]'>
                  <AgentLogo agent={instance.kind} icon={instance.icon} />
                  {instance.displayName}
                </SelectItem>
              ))
          )}
        </SelectGroup>
      </SelectContent>
    </Select>
  )
}
