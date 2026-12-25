import { Fragment, type ReactElement } from 'react'

import { useConnection } from '@/stores/connection'

function PerDesktop({ children }: { children: ReactElement }) {
  const desktopId = useConnection((state) => state.settings.activeDesktopId)
  return <Fragment key={desktopId}>{children}</Fragment>
}

type LayoutProps = { route: { name: string }; children: ReactElement }

// A screen may hold what it read from one computer, and after a switch its buttons would act on the next one. So every
// screen starts over then, except those named here: they hold nothing of a computer, or leave by themselves.
export function perDesktop(...except: string[]) {
  return ({ route, children }: LayoutProps) =>
    except.includes(route.name) ? children : <PerDesktop>{children}</PerDesktop>
}
