import type { useNavigate } from '@tanstack/react-router'
import { ipc } from '@/lib/ipc'
import { isIdeWindow } from '@/lib/window'
import { SETUP_PAGE, SETUP_PATH, SETUP_STEPS } from './constants'
import { useSetup } from './store'

type Navigate = ReturnType<typeof useNavigate>

export const isSetupPath = (pathname: string): boolean => pathname === SETUP_PATH

export const openSetup = (navigate: Navigate) => {
  if (isIdeWindow) {
    ipc.windowShowPage(SETUP_PAGE).catch((error: unknown) => console.error('Could not open the setup', error))
    return
  }
  if (isSetupPath(window.location.pathname)) return
  // One that is not done yet goes on where it stopped.
  if (useSetup.getState().isDone) {
    useSetup.setState({ step: SETUP_STEPS[0].id, projectId: null, languages: null, scan: null })
  }
  useSetup.setState({ returnTo: `${window.location.pathname}${window.location.search}` })
  void navigate({ to: SETUP_PATH })
}
