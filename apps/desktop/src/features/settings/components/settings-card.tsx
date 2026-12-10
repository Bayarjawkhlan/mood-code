import type { ReactNode } from 'react'
import { useTranslate } from '@/lib/i18n'
import { cn, isMacOS } from '@/lib/utils'
import { useSettings } from '../store'
import type { SettingsRowDef } from '../types'
import { rowGroups } from '../utils'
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
    <div className='flex min-w-0 flex-1 flex-col gap-0.5'>
      <label htmlFor={id} className='text-[13px] leading-5 text-foreground'>
        {title}
      </label>
      <div id={`${id}-description`} className='text-xs leading-4 text-pretty text-muted-foreground'>
        {description}
      </div>
    </div>
    <div className={cn('flex', stacked ? 'w-full' : 'shrink-0 justify-end')}>{children}</div>
  </div>
)

const SettingsRow = ({ row }: { row: SettingsRowDef }) => {
  const translate = useTranslate()
  const isShown = useSettings((state) => (row.dependsOn ? state[row.dependsOn] : true))

  if (!isShown || (row.macOnly && !isMacOS())) return null

  const id = `setting-${row.field}`
  return (
    <SettingsRowFrame
      id={id}
      title={translate(row.title)}
      description={translate(row.description)}
      stacked={row.stacked}
    >
      <SettingControl field={row.field} id={id} describedBy={`${id}-description`} />
    </SettingsRowFrame>
  )
}

type SettingsCardProps = { rows: ReadonlyArray<SettingsRowDef>; children?: ReactNode }

export const SettingsCard = ({ rows, children }: SettingsCardProps) => {
  const translate = useTranslate()
  const groups = rowGroups(rows)
  if (groups.length <= 1 && !groups[0]?.label) {
    return (
      <div className='divide-y rounded-lg border bg-card'>
        {rows.map((row) => (
          <SettingsRow key={row.field} row={row} />
        ))}
        {children}
      </div>
    )
  }
  return (
    <div className='flex flex-col gap-6'>
      {groups.map((group, index) => (
        <section
          key={group.label?.id ?? index}
          aria-label={group.label ? translate(group.label) : undefined}
          className='flex flex-col gap-2'
        >
          {group.label ? (
            <h3 className='px-4 text-[13px] font-medium text-muted-foreground'>{translate(group.label)}</h3>
          ) : null}
          {group.note ? <p className='px-4 text-xs text-muted-foreground'>{translate(group.note)}</p> : null}
          <div className='divide-y rounded-lg border bg-card'>
            {group.rows.map((row) => (
              <SettingsRow key={row.field} row={row} />
            ))}
            {index === groups.length - 1 ? children : null}
          </div>
        </section>
      ))}
    </div>
  )
}
