import { useLingui } from '@lingui/react/macro'
import { useProviders } from '@/features/models/store'
import { providerLabel } from '@/features/models/utils'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { accountLabel } from '@/features/threads/fallback'
import type { ThreadParent } from '@/features/workspace/types'
import type { AgentKind } from '@/lib/ipc'
import { SplitIcon } from 'lucide-react'

type SubThreadOriginProps = { parent: ThreadParent; instanceId: string | null; agent: AgentKind }

export const SubThreadOrigin = ({ parent, instanceId, agent }: SubThreadOriginProps) => {
  const { t } = useLingui()
  const instance = useProviders((state) => state.instances.find((candidate) => candidate.id === instanceId))

  const provider = providerLabel(agent)
  const account = instance ? accountLabel(instance.displayName, providerLabel(instance.kind)) : provider
  const { reason } = parent
  const accountWhy = (() => {
    if (reason.account.kind === 'onlyAccount') return t`the only ${provider} account`
    const left = reason.account.fiveHourLeft
    return left === null
      ? t`most usage left of the ${provider} accounts`
      : t`most room in its 5-hour window, ${left}% left`
  })()
  const providerWhy = (() => {
    switch (reason.provider.kind) {
      case 'parent':
        return null
      case 'namedInPrompt': {
        const { word } = reason.provider
        return t`your prompt named “${word}”`
      }
      case 'otherProvidersAllowed':
        return t`Settings allow other providers`
    }
  })()
  const short = providerWhy ?? accountWhy
  const full = providerWhy ? `${account}: ${providerWhy}; ${accountWhy}` : `${account}: ${accountWhy}`
  return (
    <IconTooltip label={full}>
      <span className='pointer-events-auto relative flex min-w-0 flex-1 items-center gap-1'>
        <SplitIcon aria-hidden className='size-3 shrink-0' />
        <span className='min-w-0 truncate'>{`${account} · ${short}`}</span>
      </span>
    </IconTooltip>
  )
}
