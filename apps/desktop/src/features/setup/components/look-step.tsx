import { useLingui } from '@lingui/react/macro'
import { RadioGroup } from '@/components/ui/radio-group'
import { SettingsRowFrame } from '@/features/settings/components/settings-card'
import { THEMES } from '@/features/settings/constants'
import { useSettings } from '@/features/settings/store'
import { SchemeControl } from '@/features/themes/components/scheme-control'
import { ThemeCard } from '@/features/themes/components/theme-card'
import { customThemes, themeScheme } from '@/features/themes/utils'

const SCHEME_ID = 'setup-scheme'

export const LookStep = () => {
  const { t } = useLingui()
  const theme = useSettings((state) => state.theme)
  const userThemes = useSettings((state) => state.userThemes)
  const pluginThemes = useSettings((state) => state.pluginThemes)
  const update = useSettings((state) => state.update)

  const own = customThemes({ userThemes, pluginThemes })
  const scheme = themeScheme(theme, own)
  const cards = [
    ...THEMES.map((item) => ({ id: item.id, label: 'short' in item ? item.short : item.label, title: item.label })),
    ...own.map((item) => ({ id: item.id, label: item.label, title: item.label }))
  ].filter((card) => themeScheme(card.id, own) === scheme)
  return (
    <div className='flex flex-col gap-5'>
      <SettingsRowFrame id={SCHEME_ID} title={t`Light or dark`} description={t`System changes with this computer.`}>
        <SchemeControl labelledBy={`${SCHEME_ID}-label`} describedBy={`${SCHEME_ID}-description`} />
      </SettingsRowFrame>
      <RadioGroup
        aria-label={t`Theme`}
        value={theme}
        onValueChange={(value) => update({ theme: value })}
        className='grid grid-cols-[repeat(auto-fill,minmax(8.5rem,1fr))] gap-2.5'
      >
        {cards.map((card) => (
          <ThemeCard key={card.id} id={card.id} label={card.label} title={card.title} />
        ))}
      </RadioGroup>
    </div>
  )
}
