import { createFileRoute, redirect } from '@tanstack/react-router'
import { SETUP_PATH } from '@/features/setup/constants'
import { isSetupNext } from '@/features/setup/utils'
import { rememberWorkspaceHref } from '@/features/shell/utils'
import { isLaunching, splitHref, takeStartupSplit } from '@/features/splits/utils'

export const Route = createFileRoute('/')({
  // Launch opens the Inbox; the saved splits wait behind it, so Threads and the thread tabs return to them.
  beforeLoad: ({ preload }) => {
    if (!preload && isLaunching()) {
      const split = takeStartupSplit()
      rememberWorkspaceHref(split ? splitHref(split) : '/threads')
      if (isSetupNext()) throw redirect({ to: SETUP_PATH, replace: true })
    }
    throw redirect({ to: '/inbox', replace: true })
  }
})
