import { useLingui } from '@lingui/react/macro'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useSettings } from '@/features/settings/store'
import { useTranslate } from '@/lib/i18n'
import { PROVIDERS, PROVIDER_IDS } from '../constants'
import { parseSuggestionProvider } from '../setup'

type SuggestionProviderSelectProps = { id: string; describedBy: string }

// The select takes no empty value.
const NONE = 'none'

export const SuggestionProviderSelect = ({ id, describedBy }: SuggestionProviderSelectProps) => {
  const { t } = useLingui()
  const translate = useTranslate()
  const provider = useSettings((state) => state.codeSuggestionProvider)
  const update = useSettings((state) => state.update)

  const none = t`None`
  return (
    <Select
      value={provider ?? NONE}
      onValueChange={(value) => update({ codeSuggestionProvider: parseSuggestionProvider(value) })}
    >
      <SelectTrigger id={id} aria-describedby={describedBy} className='w-60 text-[13px]'>
        <SelectValue>{provider === null ? none : translate(PROVIDERS[provider].name)}</SelectValue>
      </SelectTrigger>
      <SelectContent position='popper' align='end'>
        <SelectGroup>
          <SelectItem value={NONE} className='text-[13px]'>
            {none}
          </SelectItem>
          {PROVIDER_IDS.map((item) => (
            <SelectItem key={item} value={item} className='text-[13px]'>
              {translate(PROVIDERS[item].name)}
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  )
}
