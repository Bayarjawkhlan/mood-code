import { ChevronUpIcon, CodeIcon, LockIcon, PencilIcon, ShieldOffIcon, ZapIcon } from 'lucide-react'

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Toggle } from '@/components/ui/toggle'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { ACCESS_OPTIONS } from '@/features/settings/constants'
import type { Access } from '@/lib/ipc'

type PickerFooterProps = {
  fast: boolean
  fastBlocker: string | null
  showUltracode: boolean
  ultracode: boolean
  access: Access
  onFastChange: (fast: boolean) => void
  onUltracodeChange: (ultracode: boolean) => void
  onAccessChange: (access: Access) => void
}

const ACCESS_ICONS: Record<Access, typeof LockIcon> = { readOnly: LockIcon, edit: PencilIcon, full: ShieldOffIcon }

export const PickerFooter = ({
  fast,
  fastBlocker,
  showUltracode,
  ultracode,
  access,
  onFastChange,
  onUltracodeChange,
  onAccessChange
}: PickerFooterProps) => {
  const accessOption = ACCESS_OPTIONS.find((option) => option.id === access) ?? ACCESS_OPTIONS[1]
  const AccessIcon = ACCESS_ICONS[accessOption.id]

  const speed = (
    <ToggleGroup
      type="single"
      size="sm"
      spacing={0}
      value={fast && !fastBlocker ? 'fast' : 'standard'}
      onValueChange={(value) => {
        if (value) onFastChange(value === 'fast')
      }}
      disabled={fastBlocker !== null}
      aria-label="Speed"
      className="rounded-md bg-muted/50 p-0.5"
    >
      <ToggleGroupItem value="standard" className="h-6 rounded-[5px]! px-2 text-xs text-muted-foreground data-[state=on]:bg-foreground/12 data-[state=on]:text-foreground">
        Standard
      </ToggleGroupItem>
      <ToggleGroupItem value="fast" className="h-6 rounded-[5px]! px-2 text-xs text-muted-foreground data-[state=on]:bg-foreground/12 data-[state=on]:text-foreground">
        <ZapIcon className="size-3" />
        Fast
      </ToggleGroupItem>
    </ToggleGroup>
  )

  return (
    <div className="flex h-11 items-center gap-2 border-t px-2">
      {fastBlocker ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <span tabIndex={0} className="rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring/50">
              {speed}
            </span>
          </TooltipTrigger>
          <TooltipContent side="top">{fastBlocker}</TooltipContent>
        </Tooltip>
      ) : (
        speed
      )}

      {showUltracode ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <Toggle
              size="sm"
              pressed={ultracode}
              onPressedChange={onUltracodeChange}
              aria-label="Ultracode"
              className="h-7 gap-1.5 rounded-md bg-muted/50 px-2 text-xs text-muted-foreground data-[state=on]:bg-foreground/12 data-[state=on]:text-foreground"
            >
              <CodeIcon className="size-3" />
              Ultracode
            </Toggle>
          </TooltipTrigger>
          <TooltipContent side="top">Claude's Ultracode mode for this session</TooltipContent>
        </Tooltip>
      ) : null}

      <DropdownMenu>
        <DropdownMenuTrigger className="ml-auto flex h-7 items-center gap-1.5 rounded-md px-2 text-xs text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50">
          <AccessIcon className="size-3.5" />
          {accessOption.label}
          <ChevronUpIcon className="size-3" />
        </DropdownMenuTrigger>
        <DropdownMenuContent side="top" align="end" className="w-72">
          <DropdownMenuRadioGroup value={access}             onValueChange={(value) => {
              const next = ACCESS_OPTIONS.find((option) => option.id === value)
              if (next) onAccessChange(next.id)
            }}
          >
            {ACCESS_OPTIONS.map((option) => (
              <DropdownMenuRadioItem key={option.id} value={option.id} className="items-start py-1.5">
                <span className="flex flex-col gap-0.5">
                  <span className="text-[13px]">{option.label}</span>
                  <span className="text-xs text-muted-foreground">{option.description}</span>
                </span>
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}
