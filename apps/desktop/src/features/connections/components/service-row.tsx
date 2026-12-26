import { useLingui } from '@lingui/react/macro'
import type { ReactNode } from 'react'
import { Badge } from '@/components/ui/badge'
import type { ConnectionUse } from '../uses'

type ServiceRowProps = {
  mark: ReactNode
  name: string
  badge: string | null
  // One line each: who is signed in, when it was last reached, what is wrong.
  lines: ReadonlyArray<string>
  uses: ReadonlyArray<ConnectionUse>
  problem?: string | null
  actions: ReactNode
  children?: ReactNode
}

export const ServiceRow = ({ mark, name, badge, lines, uses, problem, actions, children }: ServiceRowProps) => {
  const { t } = useLingui()
  const usedBy = useUseLabels(uses).join(', ')
  return (
    <section aria-label={name} className='flex flex-col gap-3 px-4 py-3.5'>
      <div className='flex flex-wrap items-start gap-x-6 gap-y-3'>
        <div className='flex min-w-0 flex-[1_1_16rem] flex-col gap-1'>
          <h3 className='flex items-center gap-2 text-[13px] leading-5 font-medium text-foreground'>
            {mark}
            {name}
            {badge === null ? null : (
              <Badge variant='outline' className='text-[11px] text-muted-foreground'>
                {badge}
              </Badge>
            )}
          </h3>
          <div className='flex flex-col text-xs leading-5 text-pretty text-muted-foreground'>
            {lines.map((line) => (
              <p key={line} className='wrap-anywhere'>
                {line}
              </p>
            ))}
            {usedBy === '' ? null : <p className='wrap-anywhere'>{t`Used for: ${usedBy}`}</p>}
          </div>
          {problem ? (
            <p role='alert' className='text-xs leading-5 wrap-anywhere text-destructive select-text'>
              {problem}
            </p>
          ) : null}
        </div>
        <div className='flex shrink-0 flex-wrap items-center gap-2'>{actions}</div>
      </div>
      {children}
    </section>
  )
}

export const useUseLabels = (uses: ReadonlyArray<ConnectionUse>) => {
  const { t } = useLingui()
  return uses.map((use) => {
    switch (use.kind) {
      case 'git':
        return t`issues and pull requests`
      case 'jobs':
        return t`adding jobs from issues`
      case 'bot': {
        const { name } = use
        return t`the bot ${name}`
      }
      case 'trigger': {
        const { name, bot } = use
        return t`the trigger “${name}” of ${bot}`
      }
      case 'automation': {
        const { name } = use
        return t`the automation “${name}”`
      }
    }
  })
}
