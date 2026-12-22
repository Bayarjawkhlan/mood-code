import { useLingui } from '@lingui/react/macro'
import { useEffect } from 'react'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useSettings } from '@/features/settings/store'
import { iconThemes } from '@/features/user-plugins/contributions'
import { useUserPlugins } from '@/features/user-plugins/store'
import { MATERIAL_ICON_THEME } from '../constants'
import { usePlugins } from '../store'
import { loadCatalog } from '../utils'

type IconThemeSelectProps = { id: string; describedBy: string }

export const IconThemeSelect = ({ id, describedBy }: IconThemeSelectProps) => {
  const { t } = useLingui()
  const iconTheme = useSettings((state) => state.iconTheme)
  const update = useSettings((state) => state.update)
  const catalog = usePlugins((state) => state.catalog)
  const installed = usePlugins((state) => state.installed)
  const userPlugins = useUserPlugins((state) => state.plugins)

  useEffect(() => {
    void loadCatalog()
  }, [])

  const themes = (catalog ?? []).filter((plugin) => plugin.category === 'iconTheme' && plugin.id in installed)
  const added = iconThemes(userPlugins).map(({ id: themeId, name, pluginName }) => ({
    id: themeId,
    name: `${name} · ${pluginName}`
  }))
  const options = [{ id: MATERIAL_ICON_THEME, name: t`Material (built in)` }, ...themes, ...added]
  return (
    <Select value={iconTheme} onValueChange={(value) => update({ iconTheme: value })}>
      <SelectTrigger id={id} aria-describedby={describedBy} className='w-52 text-[13px]'>
        <SelectValue>{options.find((option) => option.id === iconTheme)?.name ?? t`Material (built in)`}</SelectValue>
      </SelectTrigger>
      <SelectContent position='popper' align='end'>
        <SelectGroup>
          {options.map((option) => (
            <SelectItem key={option.id} value={option.id} className='text-[13px]'>
              {option.name}
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  )
}
