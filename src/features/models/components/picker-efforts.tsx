import { CheckIcon } from 'lucide-react'

import type { CatalogModel } from '@/lib/ipc'
import { cn } from '@/lib/utils'

import { effortLabel } from '../utils'

type PickerEffortsProps = {
  model: CatalogModel | undefined
  isDefaultModel: boolean
  effort: string | null
  onEffortChange: (effort: string | null) => void
}

const EffortRow = ({
  label,
  isSelected,
  isDefault,
  onClick
}: {
  label: string
  isSelected: boolean
  isDefault: boolean
  onClick: () => void
}) => (
  <button
    type="button"
    role="menuitemradio"
    aria-checked={isSelected}
    onClick={onClick}
    className="flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-[13px] outline-none hover:bg-muted focus-visible:bg-muted"
  >
    <span className="flex-1 truncate">{label}</span>
    {isDefault ? <span className="text-xs text-muted-foreground">Default</span> : null}
    <CheckIcon className={cn('size-3.5 shrink-0 text-foreground', !isSelected && 'invisible')} />
  </button>
)

export const PickerEfforts = ({ model, isDefaultModel, effort, onEffortChange }: PickerEffortsProps) => {
  const efforts = model?.efforts ?? []
  const defaultEffort = model?.defaultEffort ?? null
  const shown = effort ?? defaultEffort

  return (
    <div className="flex min-h-0 flex-col border-l">
      <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-b px-3 text-[13px]">
        <span className="text-muted-foreground">Reasoning</span>
        <span className="truncate text-xs text-muted-foreground">
          {isDefaultModel ? 'Default model' : model?.displayName}
        </span>
      </div>
      <div role="menu" aria-label="Reasoning level" className="flex min-h-0 flex-col gap-px overflow-y-auto p-1">
        {isDefaultModel || efforts.length === 0 ? (
          <p className="px-2 py-2 text-xs leading-5 text-muted-foreground">
            {isDefaultModel
              ? 'The CLI picks the model and its reasoning level. Choose a model to set one.'
              : `${model?.displayName ?? 'This model'} has no reasoning levels.`}
          </p>
        ) : (
          <>
            {defaultEffort === null ? (
              <EffortRow label="Default" isSelected={effort === null} isDefault={false} onClick={() => onEffortChange(null)} />
            ) : null}
            {efforts.map((level) => (
              <EffortRow
                key={level}
                label={effortLabel(level)}
                isSelected={shown === level}
                isDefault={level === defaultEffort}
                onClick={() => onEffortChange(level)}
              />
            ))}
          </>
        )}
      </div>
    </div>
  )
}
