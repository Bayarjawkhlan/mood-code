import { Trans } from '@lingui/react/macro'
import type { ReactNode } from 'react'

type SettingsHeaderProps = { title: ReactNode; description: ReactNode; action?: ReactNode }

export const SettingsHeader = ({ title, description, action }: SettingsHeaderProps) => (
  <header className='flex items-start gap-6'>
    <div className='flex min-w-0 flex-1 flex-col gap-1'>
      <span className='label'>
        <Trans>Settings</Trans>
      </span>
      <h1 className='text-[22px] leading-8 font-semibold text-foreground'>{title}</h1>
      <p className='text-[13px] leading-5 text-pretty text-fg2'>{description}</p>
    </div>
    {action ? <div className='flex shrink-0 items-center gap-2 pt-7'>{action}</div> : null}
  </header>
)
