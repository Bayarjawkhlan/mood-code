import type { ReactNode } from 'react'
import { useTranslate } from '@/lib/i18n'
import { cn, isMacOS } from '@/lib/utils'
import { useSettings } from '../store'
import type { SettingsRowDef } from '../types'
import { rowGroups } from '../utils'
import { ChangedMark } from './changed-mark'
import { SettingControl } from './setting-control'

type SettingsRowFrameProps = {
  id: string
  title: string
  description: ReactNode
  stacked?: boolean
  mark?: ReactNode
  children: ReactNode
}

export const SettingsRowFrame = ({
  id,
  title,
  description,
  stacked = false,
  mark,
  children
}: SettingsRowFrameProps) => (
  <div
    data-setting
    className={cn(
      'group/setting flex min-h-16 border-b border-line py-3.5',
      stacked ? 'flex-col gap-3' : 'flex-wrap items-center gap-x-8 gap-y-3'
    )}
  >
    <div className={cn('flex min-w-0 flex-col gap-1', !stacked && 'flex-[1_1_6rem]')}>
      <div className='leading-5'>
        <label id={`${id}-label`} htmlFor={id} className='text-[13.5px] leading-5 font-medium text-foreground'>
          {title}
        </label>
        {mark}
      </div>
      <div id={`${id}-description`} className='text-[12.5px] leading-4.5 text-pretty text-muted-foreground'>
        {description}
      </div>
    </div>
    <div data-setting-control className={cn('flex', stacked ? 'w-full' : 'max-w-full shrink-0 justify-end')}>
      {children}
    </div>
  </div>
)

export const SettingsGroupHeading = ({ children }: { children: ReactNode }) => (
  <h3 className='flex items-center gap-3 pb-1'>
    <span className='label'>{children}</span>
    <span aria-hidden className='h-px flex-1 bg-line' />
  </h3>
)

const SettingsRow = ({ row, isAlwaysShown }: { row: SettingsRowDef; isAlwaysShown: boolean }) => {
  const translate = useTranslate()
  const isShown = useSettings((state) => {
    if (!row.dependsOn || isAlwaysShown) return true
    return typeof row.dependsOn === 'function' ? row.dependsOn(state) : state[row.dependsOn]
  })

  if (!isShown || (row.macOnly && !isMacOS())) return null

  const id = `setting-${row.field}`
  return (
    <SettingsRowFrame
      id={id}
      title={translate(row.title)}
      description={translate(row.description)}
      stacked={row.stacked}
      mark={<ChangedMark row={row} />}
    >
      <SettingControl field={row.field} id={id} describedBy={`${id}-description`} />
    </SettingsRowFrame>
  )
}

type SettingsCardProps = {
  rows: ReadonlyArray<SettingsRowDef>
  // Also rows whose switch is off.
  showAll?: boolean
  children?: ReactNode
}

export const SettingsCard = ({ rows, showAll = false, children }: SettingsCardProps) => {
  const translate = useTranslate()
  const groups = rowGroups(rows)
  return (
    <div className='flex flex-col gap-8'>
      {groups.map((group, index) => (
        <section
          key={group.label?.id ?? index}
          aria-label={group.label ? translate(group.label) : undefined}
          className='flex flex-col'
        >
          {group.label ? <SettingsGroupHeading>{translate(group.label)}</SettingsGroupHeading> : null}
          {group.note ? <p className='pt-1 text-[12.5px] text-muted-foreground'>{translate(group.note)}</p> : null}
          {group.rows.map((row) => (
            <SettingsRow key={row.field} row={row} isAlwaysShown={showAll} />
          ))}
          {index === groups.length - 1 ? children : null}
        </section>
      ))}
    </div>
  )
}
