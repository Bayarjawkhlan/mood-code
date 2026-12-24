import { Trans, useLingui } from '@lingui/react/macro'
import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { toast } from 'sonner'
import { ipc } from '@/lib/ipc'
import type { StandingRule } from '@/lib/ipc'
import { XIcon } from 'lucide-react'
import { ruleLabel } from '../labels'

type RulesListProps = {
  // An automation's id, or the name a bot's rules are kept under.
  scheduleId: string | null
  isCleared: boolean
  title?: ReactNode
  empty?: ReactNode
}

export const RulesList = ({ scheduleId, isCleared, title, empty }: RulesListProps) => {
  const { t } = useLingui()

  const [rules, setRules] = useState<Array<StandingRule>>([])

  useEffect(() => {
    if (scheduleId === null) return
    let cancelled = false
    ipc
      .automationRules(scheduleId)
      .then((found) => {
        if (!cancelled) setRules(found)
      })
      .catch((error: unknown) => console.error('Could not read the rules of an automation', error))
    return () => {
      cancelled = true
    }
  }, [scheduleId])

  const handleRemove = async (ruleId: string) => {
    if (scheduleId === null) return
    try {
      setRules(await ipc.automationRuleRemove(scheduleId, ruleId))
    } catch (error) {
      toast.error(String(error))
    }
  }

  return (
    <div className='flex flex-col gap-1.5 pt-3'>
      {title ?? (
        <h3 className='text-[13px] text-foreground'>
          <Trans>Always allowed</Trans>
        </h3>
      )}
      {rules.length === 0 ? (
        <p className='text-[12px] text-muted-foreground'>
          {empty ?? (
            <Trans>
              Nothing yet. When a run asks for permission, you can choose Always allow in this automation, and it is
              listed here.
            </Trans>
          )}
        </p>
      ) : (
        <ul className='flex flex-col'>
          {rules.map(({ id, rule }) => (
            <li key={id} className='flex min-h-9 items-center gap-2 border-b border-line text-[13px] last:border-b-0'>
              <span className='shrink-0'>{ruleLabel(rule)}</span>
              {rule.type === 'command' ? (
                <code className='min-w-0 flex-1 truncate font-mono text-[11.5px] text-fg2' title={rule.command}>
                  {rule.command}
                </code>
              ) : (
                <span className='flex-1' />
              )}
              <button
                type='button'
                aria-label={t`Remove this rule`}
                title={t`Remove this rule`}
                onClick={() => void handleRemove(id)}
                className='icon-action'
              >
                <XIcon />
              </button>
            </li>
          ))}
        </ul>
      )}
      {isCleared && rules.length > 0 ? (
        <p className='text-[12px] text-warn'>
          <Trans>Saving removes these. They were for the folder, agent and access it had before.</Trans>
        </p>
      ) : null}
    </div>
  )
}
