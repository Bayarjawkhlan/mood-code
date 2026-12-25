import { useEffect } from 'react'
import { usePlugins } from '../store'
import { loadCatalog } from '../utils'
import { InstallPickerDialog } from './install-picker-dialog'
import { ToolchainDialog } from './toolchain-dialog'

// App-wide, so the install picker opens in place from the right sidebar nudge and from formatter toasts.
export const PluginDialogs = () => {
  const catalog = usePlugins((state) => state.catalog)
  const pickerId = usePlugins((state) => state.pickerId)
  const toolchain = usePlugins((state) => state.toolchain)
  const openPicker = usePlugins((state) => state.openPicker)
  const openToolchain = usePlugins((state) => state.openToolchain)

  useEffect(() => {
    if (pickerId !== null || toolchain !== null) void loadCatalog()
  }, [pickerId, toolchain])

  const picker = catalog?.find((plugin) => plugin.id === pickerId)
  const toolchainPlugin = catalog?.find((plugin) => plugin.id === toolchain?.pluginId)
  return (
    <>
      {picker ? <InstallPickerDialog key={picker.id} plugin={picker} onClose={() => openPicker(null)} /> : null}
      {toolchain && toolchainPlugin ? (
        <ToolchainDialog
          plugin={toolchainPlugin}
          toolIds={toolchain.toolIds}
          onTab={toolchain.onTab}
          onClose={() => openToolchain(null)}
        />
      ) : null}
    </>
  )
}
