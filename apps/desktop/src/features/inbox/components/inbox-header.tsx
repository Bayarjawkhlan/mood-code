import { plural } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { useEnvironments } from '@/features/environments/store'
import { EVERYWHERE } from '../constants'
import type { InboxScope, InboxSummary } from '../types'

const ALL = 'everywhere'
const THIS_MAC = 'this-mac'

const scopeValue = (scope: InboxScope) => (scope.kind === 'everywhere' ? ALL : (scope.environmentId ?? THIS_MAC))

type InboxHeaderProps = { summary: InboxSummary; scope: InboxScope; onScopeChange: (scope: InboxScope) => void }

export const InboxHeader = ({ summary, scope, onScopeChange }: InboxHeaderProps) => {
  const { t } = useLingui()

  const environments = useEnvironments((state) => state.environments)

  const handleValueChange = (value: string) => {
    if (value === '') return
    if (value === ALL) onScopeChange(EVERYWHERE)
    else onScopeChange({ kind: 'computer', environmentId: value === THIS_MAC ? null : value })
  }

  const parts = [
    plural(summary.threads, { one: '# thread', other: '# threads' }),
    plural(summary.projects, { one: '# project', other: '# projects' }),
    ...(environments.length > 0 ? [plural(summary.computers, { one: '# computer', other: '# computers' })] : [])
  ]
  return (
    <header className='flex shrink-0 items-start gap-4 px-7 pt-5 pb-3'>
      <div className='flex min-w-0 flex-1 flex-col gap-1'>
        <h1 className='text-xl leading-7 font-medium tracking-tight'>
          <Trans>Inbox</Trans>
        </h1>
        <p className='truncate font-mono text-[11.5px] text-muted-foreground'>{parts.join(' · ')}</p>
      </div>
      {environments.length > 0 ? (
        <ToggleGroup
          type='single'
          size='sm'
          variant='outline'
          spacing={0}
          aria-label={t`Show threads from`}
          value={scopeValue(scope)}
          onValueChange={handleValueChange}
          className='mt-1 shrink-0'
        >
          <ToggleGroupItem value={ALL} className='h-7 px-2.5 text-xs'>
            <Trans>Everywhere</Trans>
          </ToggleGroupItem>
          <ToggleGroupItem value={THIS_MAC} className='h-7 px-2.5 text-xs'>
            <Trans>This Mac</Trans>
          </ToggleGroupItem>
          {environments.map((environment) => (
            <ToggleGroupItem key={environment.id} value={environment.id} className='h-7 max-w-40 px-2.5 text-xs'>
              <span className='truncate'>{environment.name}</span>
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      ) : null}
    </header>
  )
}
