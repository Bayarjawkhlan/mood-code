import { RadioGroup as RadioGroupPrimitive } from 'radix-ui'

import { RadioGroup } from '@/components/ui/radio-group'

import { THEMES } from '../constants'
import { useSettings } from '../store'
import type { ThemeId } from '../types'

type ThemePickerProps = { id: string; describedBy: string }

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
      className="flex w-auto gap-2"
    >
      {THEMES.map((item) => (
        <RadioGroupPrimitive.Item
          key={item.id}
          value={item.id}
          className="group flex w-22 flex-col items-center gap-1.5 rounded-lg p-1 focus-ring"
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
          <span className="text-xs text-muted-foreground group-aria-checked:text-foreground">{item.label}</span>
        </RadioGroupPrimitive.Item>
      ))}
    </RadioGroup>
  )
}
