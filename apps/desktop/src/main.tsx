import '@/styles/globals.css'
import { I18nProvider } from '@lingui/react'
import { createRoot } from 'react-dom/client'
import { StrictMode, useEffect } from 'react'
import { RouterProvider, createRouter, useRouterState } from '@tanstack/react-router'
import { toast } from 'sonner'
import { Toaster } from '@/components/ui/sonner'
import { TooltipProvider } from '@/components/ui/tooltip'
import { startAutoSave } from '@/features/editor/auto-save'
import { restoreEditor } from '@/features/editor/session'
import { reopenIdeWindows, startIdeWindow } from '@/features/ide-window/utils'
import { adoptDownloads } from '@/features/plugins/utils'
import { applyInterfaceFontSize, isDarkTheme, useSettings } from '@/features/settings/store'
import { isSetupPath } from '@/features/setup/open'
import { continueInstalls } from '@/features/setup/utils'
import { watchSystemContrast } from '@/features/themes/contrast'
import { watchSystemScheme } from '@/features/themes/scheme'
import { watchDictatedText } from '@/features/voice/anywhere'
import { activateLanguage, i18n } from '@/lib/i18n'
import { hydrate, saveStateNow } from '@/lib/persist'
import { isIdeWindow } from '@/lib/window'
import { LucideProvider } from 'lucide-react'
import { routeTree } from './routeTree.gen'

const router = createRouter({ routeTree, defaultPreload: 'intent' })

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router
  }
}

const root = document.getElementById('root')
if (!root) throw new Error('Missing #root element')

// Sonner drops toasts raised before its Toaster subscribes, and the router mounts its routes only after
// router.load(), so the Toaster lives here and the notice waits for the first commit.
const StartupNotice = ({ message }: { message: string }) => {
  useEffect(() => {
    const timer = setTimeout(() =>
      toast.error(message, { id: 'startup-notice', duration: Infinity, closeButton: true })
    )
    return () => clearTimeout(timer)
  }, [message])
  return null
}

// The setup has its buttons in the bottom right corner, 57px high.
const SETUP_OFFSET = { bottom: 72 }

const AppToaster = () => {
  const theme = useSettings((state) => state.theme)
  const isSetup = useRouterState({ router, select: (state) => isSetupPath(state.location.pathname) })
  return (
    <Toaster
      theme={isDarkTheme(theme) ? 'dark' : 'light'}
      position='bottom-right'
      offset={isSetup ? SETUP_OFFSET : undefined}
    />
  )
}

// State loads before the first render so persisted threads never flash.
void hydrate({ readOnly: isIdeWindow }).then(async (notice) => {
  startIdeWindow()
  await restoreEditor(saveStateNow)
  startAutoSave()
  void watchDictatedText()
  // Before the IDE windows open, because they read the theme from state.json.
  if (!isIdeWindow && watchSystemScheme()) {
    await saveStateNow().catch((error: unknown) => console.error('Could not save state', error))
  }
  // Before the first render, whose worktree cleanup must know what those windows have open.
  await reopenIdeWindows()
  if (!isIdeWindow) void adoptDownloads().then(continueInstalls)
  activateLanguage(useSettings.getState().language)
  applyInterfaceFontSize(useSettings.getState().interfaceFontSize)
  watchSystemContrast(() => useSettings.getState().contrast)
  createRoot(root).render(
    <StrictMode>
      <I18nProvider i18n={i18n}>
        <LucideProvider strokeWidth={1.5}>
          <TooltipProvider>
            <RouterProvider router={router} />
            <AppToaster />
            {notice ? <StartupNotice message={notice} /> : null}
          </TooltipProvider>
        </LucideProvider>
      </I18nProvider>
    </StrictMode>
  )
})
