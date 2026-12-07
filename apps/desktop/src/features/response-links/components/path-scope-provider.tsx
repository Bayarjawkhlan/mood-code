import type { ReactNode } from 'react'

import { PathScopeContext, useThreadPathScope } from '../utils'

type PathScopeProviderProps = { threadId: string; children: ReactNode }

export const PathScopeProvider = ({ threadId, children }: PathScopeProviderProps) => {
  const scope = useThreadPathScope(threadId)

  return <PathScopeContext value={scope}>{children}</PathScopeContext>
}
