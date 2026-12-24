import { Trans, useLingui } from '@lingui/react/macro'
import { SERVICES } from '../constants'
import { useConnections } from '../store'
import { openServices } from '../utils'
import { ServiceMark } from './service-mark'

// One line for each refused key, for as long as it is refused, however often it was tried.
export const InboxConnections = () => {
  const { t } = useLingui()
  const statuses = useConnections((state) => state.statuses)

  const refused = (statuses ?? []).filter((status) => status.refusedAt !== null)
  if (refused.length === 0) return null
  return (
    <section aria-label={t`Connections that need you`} className='shrink-0'>
      <h2 className='flex h-11 items-center gap-2 border-b border-line px-7'>
        <span className='label'>
          <Trans>Connections that need you</Trans>
        </span>
        <span className='label tabular-nums'>{refused.length}</span>
      </h2>
      <ul>
        {refused.map(({ service, account: { workspace } }) => (
          <li key={service} className='border-b border-line'>
            <button
              type='button'
              onClick={openServices}
              className='flex w-full items-center gap-2 px-7 py-2 text-left focus-ring hover:bg-raise'
            >
              <ServiceMark service={service} />
              <span className='min-w-0 truncate text-[13px] text-foreground'>
                {[SERVICES[service].name, workspace].filter((part) => part !== '').join(' · ')}
              </span>
              <span className='ml-auto max-w-[55%] shrink-0 truncate text-[12.5px] text-warn'>
                <Trans>The key is not accepted any more</Trans>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}
