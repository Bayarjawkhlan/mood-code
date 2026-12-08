import type { LanguageDescription } from '@codemirror/language'
import { Trans, useLingui } from '@lingui/react/macro'
import { useRef } from 'react'
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover'
import { fileIconName, useIconUrl } from '@/features/files/utils'
import { findLanguage, pickableLanguages } from '../prompt-text'

const PLAIN_TEXT_ICON = fileIconName('plain.txt')

// Python's first extensions are Bazel's, so an icon named after the language wins over the extension order.
const languageIconName = (description: LanguageDescription) => {
  const icons = description.extensions.map((extension) => fileIconName(`file.${extension}`))
  const named = icons.find((icon) => icon === description.name.toLowerCase())
  return named ?? icons.find((icon) => icon !== fileIconName('file')) ?? fileIconName('file')
}

type LanguageIconProps = { icon: string }

const LanguageIcon = ({ icon }: LanguageIconProps) => {
  const url = useIconUrl(icon)

  if (!url) return <span aria-hidden className='size-4 shrink-0' />
  return <img src={url} alt='' draggable={false} className='size-4 shrink-0' />
}

type LanguagePickerProps = {
  anchor: HTMLElement
  value: string
  onPick: (token: string) => void
  onClose: () => void
}

export const LanguagePicker = ({ anchor, value, onPick, onClose }: LanguagePickerProps) => {
  const { t } = useLingui()

  const anchorRef = useRef(anchor)

  const handleOpenChange = (isOpen: boolean) => {
    if (!isOpen) onClose()
  }

  const current = findLanguage(value)
  return (
    <Popover open onOpenChange={handleOpenChange}>
      <PopoverAnchor virtualRef={anchorRef} />
      <PopoverContent
        side='bottom'
        align='start'
        className='w-64 p-0'
        onCloseAutoFocus={(event) => event.preventDefault()}
      >
        <Command className='bg-transparent'>
          <CommandInput autoFocus placeholder={t`Search languages`} />
          <CommandList className='max-h-72'>
            <CommandEmpty>
              <Trans>No language matches.</Trans>
            </CommandEmpty>
            <CommandGroup>
              <CommandItem
                value='plain text'
                keywords={[t`Plain text`]}
                data-checked={value === ''}
                onSelect={() => onPick('')}
              >
                <LanguageIcon icon={PLAIN_TEXT_ICON} />
                <span className='min-w-0 flex-1 truncate'>
                  <Trans>Plain text</Trans>
                </span>
              </CommandItem>
              {pickableLanguages.map(({ description, token }) => (
                <CommandItem
                  key={description.name}
                  value={description.name}
                  keywords={[token, ...description.alias]}
                  data-checked={current === description}
                  onSelect={() => onPick(token)}
                >
                  <LanguageIcon icon={languageIconName(description)} />
                  <span className='min-w-0 flex-1 truncate'>{description.name}</span>
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
