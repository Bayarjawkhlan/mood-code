import { RadioGroup as RadioGroupPrimitive } from 'radix-ui'

import { RadioGroup } from '@/components/ui/radio-group'

import { THEMES } from '../constants'
import { useSettings } from '../store'
import type { ThemeId } from '../types'

type ThemePickerProps = { id: string; describedBy: string }

const GROUPS = [
  { scheme: 'dark', label: 'Dark' },
  { scheme: 'light', label: 'Light' }
] as const

export const ThemePicker = ({ id, describedBy }: ThemePickerProps) => {
  const theme = useSettings((state) => state.theme)
  const update = useSettings((state) => state.update)

  return (
    <RadioGroup
      id={id}
      aria-label="Theme"
      aria-describedby={describedBy}
      value={theme}
      onValueChange={(value) => update({ theme: value as ThemeId })}
      className="gap-4"
    >
      {GROUPS.map((group) => (
        <div key={group.scheme} role="group" aria-labelledby={`${id}-${group.scheme}`} className="flex flex-col gap-2">
          <span id={`${id}-${group.scheme}`} className="text-xs font-medium text-muted-foreground">
            {group.label}
          </span>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(7.5rem,1fr))] gap-2">
            {THEMES.filter((item) => item.scheme === group.scheme).map((item) => (
              <RadioGroupPrimitive.Item
                key={item.id}
                value={item.id}
                className="group flex flex-col items-stretch gap-1.5 rounded-lg p-1 focus-ring"
              >
                <span className="w-full overflow-hidden rounded-md ring-1 ring-border group-hover:ring-foreground/30 group-aria-checked:ring-2 group-aria-checked:ring-ring">
                  {/* The preview takes the variant's own variables, whatever theme the app shows. */}
                  <span data-theme={item.id} aria-hidden className="flex h-14 w-full">
                    <span className="w-1/3 bg-sidebar" />
                    <span className="flex flex-1 flex-col bg-background">
                      <span className="h-2.5 bg-titlebar" />
                      <span className="flex flex-1 flex-col justify-center gap-1.5 px-2">
                        <span className="h-1 w-4/5 rounded-full bg-(--code-keyword)" />
                        <span className="h-1 w-1/2 rounded-full bg-(--code-string)" />
                        <span className="h-1 w-2/3 rounded-full bg-(--code-function)" />
                      </span>
                    </span>
                  </span>
                </span>
                <span className="text-center text-xs leading-4 text-balance text-muted-foreground group-aria-checked:text-foreground">
                  {item.label}
                </span>
              </RadioGroupPrimitive.Item>
            ))}
          </div>
        </div>
      ))}
    </RadioGroup>
  )
}
