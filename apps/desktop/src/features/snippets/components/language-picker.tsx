import { Trans, useLingui } from '@lingui/react/macro'
import { Button } from '@/components/ui/button'
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { ChevronDownIcon } from 'lucide-react'
import { SNIPPET_LANGUAGES, languageName } from '../languages'

type LanguagePickerProps = {
  id: string
  languages: ReadonlyArray<string>
  onChange: (languages: Array<string>) => void
}

export const LanguagePicker = ({ id, languages, onChange }: LanguagePickerProps) => {
  const { t } = useLingui()

  const handleToggle = (language: string) =>
    onChange(languages.includes(language) ? languages.filter((item) => item !== language) : [...languages, language])

  const others = languages.filter((language) => !SNIPPET_LANGUAGES.some((item) => item.id === language))
  const options = [...others.map((language) => ({ id: language, name: language })), ...SNIPPET_LANGUAGES]
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button id={id} type='button' variant='outline' size='sm' className='w-full justify-between font-normal'>
          <span className='truncate'>
            {languages.length === 0 ? <Trans>All languages</Trans> : languages.map(languageName).join(', ')}
          </span>
          <ChevronDownIcon data-icon='inline-end' />
        </Button>
      </PopoverTrigger>
      <PopoverContent align='start' className='w-64 p-0'>
        <Command>
          <CommandInput aria-label={t`Search languages`} placeholder={t`Search languages`} />
          <CommandList className='max-h-64'>
            <CommandEmpty>
              <Trans>No language found.</Trans>
            </CommandEmpty>
            <CommandGroup>
              <CommandItem data-checked={languages.length === 0} onSelect={() => onChange([])}>
                <Trans>All languages</Trans>
              </CommandItem>
              {options.map((option) => (
                <CommandItem
                  key={option.id}
                  value={option.name}
                  keywords={[option.id]}
                  data-checked={languages.includes(option.id)}
                  onSelect={() => handleToggle(option.id)}
                >
                  {option.name}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
