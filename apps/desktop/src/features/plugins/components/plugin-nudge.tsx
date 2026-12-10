import { Trans } from '@lingui/react/macro'
import { useEffect } from 'react'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { useEditor } from '@/features/editor/store'
import type { Project } from '@/features/workspace/types'
import { isIdeWindow } from '@/lib/window'
import { nudgeFor } from '../filter'
import { usePlugins } from '../store'
import { loadCatalog } from '../utils'

export const PluginNudge = ({ project }: { project: Project }) => {
  const activePath = useEditor((state) => state.activePath)
  const catalog = usePlugins((state) => state.catalog)
  const installed = usePlugins((state) => state.installed)
  const declined = usePlugins((state) => state.declined)
  const decline = usePlugins((state) => state.decline)
  const openPicker = usePlugins((state) => state.openPicker)

  useEffect(() => {
    if (activePath !== null) void loadCatalog()
  }, [activePath])

  // An IDE window never saves state, so plugins are installed from the main window only.
  const isInProject = !isIdeWindow && activePath !== null && activePath.startsWith(`${project.path}/`)
  const plugin = catalog && isInProject ? nudgeFor(catalog, { installed, declined }, project.id, activePath) : null
  if (!plugin) return null

  const { name } = plugin
  return (
    <div className='shrink-0 px-2 pb-2'>
      <Alert className='gap-2 bg-background/60 text-[12px]'>
        <AlertDescription className='text-[12px] leading-5 text-foreground'>
          <Trans>Get the {name} plugin for completions, formatting, errors and hovers</Trans>
        </AlertDescription>
        <div className='flex items-center justify-end gap-1.5'>
          <Button size='xs' variant='ghost' onClick={() => decline(project.id, plugin.id)}>
            <Trans>Not now</Trans>
          </Button>
          <Button size='xs' onClick={() => openPicker(plugin.id)}>
            <Trans>Install…</Trans>
          </Button>
        </div>
      </Alert>
    </div>
  )
}
