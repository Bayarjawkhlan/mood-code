import type { ReactNode } from 'react'

import { cn } from '@/lib/utils'

import type { SettingsRowDef } from '../types'
import { SettingControl } from './setting-control'

type SettingsRowFrameProps = {
  id: string
  title: string
  description: ReactNode
  stacked?: boolean
  children: ReactNode
}

export const SettingsRowFrame = ({ id, title, description, stacked = false, children }: SettingsRowFrameProps) => (
  <div className={cn('flex min-h-14 px-4 py-3', stacked ? 'flex-col gap-3' : 'items-center gap-6')}>
    <div className="flex min-w-0 flex-1 flex-col gap-0.5">
      <label htmlFor={id} className="text-[13px] leading-5 text-foreground">
        {title}
      </label>
      <div id={`${id}-description`} className="text-xs leading-4 text-pretty text-muted-foreground">
        {description}
      </div>
    </div>
    <div className={cn('flex', stacked ? 'w-full' : 'shrink-0 justify-end')}>{children}</div>
  </div>
)

type SettingsCardProps = { rows: readonly SettingsRowDef[]; children?: ReactNode }

export const SettingsCard = ({ rows, children }: SettingsCardProps) => (
  <div className="divide-y rounded-lg border bg-card">
    {rows.map((row) => {
      const id = `setting-${row.field}`
      return (
        <SettingsRowFrame
          key={row.field}
          id={id}
          title={row.title}
          description={row.description}
          stacked={row.stacked}
        >
          <SettingControl field={row.field} id={id} describedBy={`${id}-description`} />
        </SettingsRowFrame>
      )
    })}
    {children}
  </div>
)
