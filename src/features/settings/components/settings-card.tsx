import type { SettingsRowDef } from '../types'
import { SettingControl } from './setting-control'

type SettingsCardProps = { rows: readonly SettingsRowDef[] }

export const SettingsCard = ({ rows }: SettingsCardProps) => (
  <div className="divide-y rounded-lg border bg-card">
    {rows.map((row) => {
      const id = `setting-${row.field}`
      const descriptionId = `${id}-description`
      return (
        <div key={row.field} className="flex min-h-14 items-center gap-6 px-4 py-3">
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <label htmlFor={id} className="text-[13px] leading-5 text-foreground">
              {row.title}
            </label>
            <p id={descriptionId} className="text-xs leading-4 text-pretty text-muted-foreground">
              {row.description}
            </p>
          </div>
          <div className="flex shrink-0 justify-end">
            <SettingControl field={row.field} id={id} describedBy={descriptionId} />
          </div>
        </div>
      )
    })}
  </div>
)
