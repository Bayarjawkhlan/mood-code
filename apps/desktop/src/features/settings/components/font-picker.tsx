import { Trans, useLingui } from '@lingui/react/macro'
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import type { FontFamily } from '@/lib/ipc'
import { ChevronDownIcon } from 'lucide-react'
import { DEFAULT_CODE_FONT, DEFAULT_INTERFACE_FONT } from '../constants'
import { useSettings } from '../store'
import type { SettingsField } from '../types'
import { firstFamily, fontStack, loadFonts, quoteFamily } from '../utils'
import type { FontKind } from '../utils'

type FontPickerProps = { kind: keyof typeof FIELDS; id: string; describedBy: string }

const FIELDS = {
  code: { field: 'codeFontFamily', fallback: DEFAULT_CODE_FONT, stack: 'code' },
  terminal: { field: 'terminalFontFamily', fallback: '', stack: 'code' },
  interface: { field: 'interfaceFontFamily', fallback: DEFAULT_INTERFACE_FONT, stack: 'interface' }
} as const satisfies Record<string, { field: SettingsField; fallback: string; stack: FontKind }>

export const FontPicker = ({ kind, id, describedBy }: FontPickerProps) => {
  const { t } = useLingui()
  const { field, fallback, stack } = FIELDS[kind]
  const value = useSettings((state) => state[field])
  const update = useSettings((state) => state.update)

  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')
  const [fonts, setFonts] = useState<Array<FontFamily> | null>(null)

  useEffect(() => {
    if (!open || fonts) return
    let cancelled = false
    loadFonts()
      .then((list) => {
        if (!cancelled) setFonts(list)
      })
      .catch((error: unknown) => {
        console.error('Could not list fonts', error)
        if (!cancelled) setFonts([])
      })
    return () => {
      cancelled = true
    }
  }, [open, fonts])

  const handlePick = (family: string) => {
    update({ [field]: family })
    setOpen(false)
    setSearch('')
  }

  const defaultLabel = fallback ? firstFamily(fallback) : t`Same as code`
  const isDefault = value === fallback
  const current = isDefault ? defaultLabel : firstFamily(value)
  const query = search.trim()
  const list = fonts ?? []
  const groups =
    stack === 'code'
      ? [
          { label: t`Monospace`, items: list.filter((font) => font.monospace) },
          { label: t`Other fonts`, items: list.filter((font) => !font.monospace) }
        ]
      : [{ label: t`Installed fonts`, items: list }]
  const isListed = list.some((font) => font.family.toLowerCase() === query.toLowerCase())

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          id={id}
          aria-describedby={describedBy}
          variant='outline'
          role='combobox'
          aria-expanded={open}
          className='w-56 justify-between text-[13px] font-normal'
        >
          <span className='truncate' style={{ fontFamily: value || undefined }}>
            {current}
          </span>
          <ChevronDownIcon className='size-4 text-muted-foreground' />
        </Button>
      </PopoverTrigger>
      <PopoverContent align='end' className='w-72 p-0'>
        <Command>
          <CommandInput value={search} onValueChange={setSearch} placeholder={t`Search fonts…`} />
          <CommandList className='max-h-80'>
            <CommandEmpty>{fonts ? t`No installed font matches.` : t`Reading installed fonts…`}</CommandEmpty>
            {query && !isListed ? (
              <CommandGroup>
                <CommandItem value={`use ${query}`} forceMount onSelect={() => handlePick(fontStack(query, stack))}>
                  <Trans>Use “{query}”</Trans>
                </CommandItem>
              </CommandGroup>
            ) : null}
            <CommandGroup>
              <CommandItem
                value={`default ${defaultLabel}`}
                data-checked={isDefault}
                onSelect={() => handlePick(fallback)}
              >
                <span style={{ fontFamily: fallback || undefined }}>{defaultLabel}</span>
                <span className='text-xs text-muted-foreground'>
                  <Trans>default</Trans>
                </span>
              </CommandItem>
            </CommandGroup>
            {groups.map((group) =>
              group.items.length > 0 ? (
                <CommandGroup key={group.label} heading={group.label}>
                  {group.items.map((font) => (
                    <CommandItem
                      key={font.family}
                      value={font.family}
                      data-checked={!isDefault && current === font.family}
                      onSelect={() => handlePick(fontStack(font.family, stack))}
                    >
                      <span className='truncate text-[14px]' style={{ fontFamily: quoteFamily(font.family) }}>
                        {font.family}
                      </span>
                    </CommandItem>
                  ))}
                </CommandGroup>
              ) : null
            )}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
