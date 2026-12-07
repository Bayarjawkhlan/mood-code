import type { ReactNode } from 'react'

import { PathScopeContext, useSessionPathScope } from '../utils'

type PathScopeProviderProps = { sessionId: string; children: ReactNode }

export const PathScopeProvider = ({ sessionId, children }: PathScopeProviderProps) => {
  const scope = useSessionPathScope(sessionId)

  return <PathScopeContext value={scope}>{children}</PathScopeContext>
}
