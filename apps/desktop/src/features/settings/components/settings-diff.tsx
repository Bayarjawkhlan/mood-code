import { useLingui } from '@lingui/react/macro'
import { useTranslate } from '@/lib/i18n'
import { ArrowRightIcon } from 'lucide-react'
import type { ChangedGroup } from '../changed'
import type { Settings } from '../types'
import { settingValueText } from '../value-text'

type SettingsDiffProps = { groups: ReadonlyArray<ChangedGroup>; from: Settings; to: Settings }

export const SettingsDiff = ({ groups, from, to }: SettingsDiffProps) => {
  const { t } = useLingui()
  const translate = useTranslate()

  return (
    <div
      role='region'
      aria-label={t`Changes`}
      tabIndex={0}
      className='flex max-h-[min(50vh,420px)] flex-col gap-4 overflow-y-auto rounded-sm border border-line p-3 focus-ring'
    >
      {groups.map((group) => (
        <section key={group.section?.id ?? 'other'} className='flex flex-col'>
          <h3 className='pb-1 label'>{group.section ? translate(group.section.label) : t`On other pages`}</h3>
          <ul className='flex flex-col'>
            {group.rows.map((row) => (
              <li
                key={row.field}
                className='grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] items-baseline gap-4 border-b border-line py-1.5 text-[13px] last:border-b-0'
              >
                <span className='text-foreground'>{translate(row.title)}</span>
                <span className='flex min-w-0 flex-wrap items-baseline gap-x-1.5 text-muted-foreground'>
                  <span className='max-w-full wrap-break-word whitespace-pre-wrap'>
                    {settingValueText(from, row.field)}
                  </span>
                  <span className='flex max-w-full items-baseline gap-1.5 text-foreground'>
                    <ArrowRightIcon
                      role='img'
                      aria-label={t`becomes`}
                      className='size-3 shrink-0 translate-y-px text-muted-foreground'
                    />
                    <span className='min-w-0 wrap-break-word whitespace-pre-wrap'>
                      {settingValueText(to, row.field)}
                    </span>
                  </span>
                </span>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  )
}
