import { useMemo } from 'react'
import { useBots } from '@/features/bots/store'
import { useSchedules } from '@/features/schedules/store'
import { KEY_SERVICES } from '../constants'
import { usesOf } from '../uses'
import { GithubRow } from './github-row'
import { KeyServiceRow } from './key-service-row'

export const ServicesSection = () => {
  const bots = useBots((state) => state.bots)
  const schedules = useSchedules((state) => state.schedules)

  const world = useMemo(() => ({ bots, schedules }), [bots, schedules])
  return (
    <div className='settings-rows'>
      <GithubRow uses={usesOf('github', world)} />
      {KEY_SERVICES.map((service) => (
        <KeyServiceRow key={service} service={service} uses={usesOf(service, world)} />
      ))}
    </div>
  )
}
