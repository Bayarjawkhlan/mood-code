import { useLingui } from '@lingui/react/macro'
import { useShallow } from 'zustand/react/shallow'
import { useCallback } from 'react'
import { useBots } from '@/features/bots/store'
import { useMemory } from './store'
import { withOwnerName } from './tree'

export const useNoteName = () => {
  const { t } = useLingui()
  const botNames = useBots(useShallow((state) => Object.fromEntries(state.bots.map((bot) => [bot.handle, bot.name]))))
  const projectNames = useMemory(
    useShallow((state) =>
      Object.fromEntries(Object.entries(state.vault?.projects ?? {}).map(([folder, project]) => [folder, project.name]))
    )
  )

  return useCallback(
    <T extends { path: string; title: string; label?: string }>(note: T) =>
      withOwnerName(
        note,
        { bots: botNames, projects: projectNames },
        {
          memoryOf: (name) => t`${name}’s memory`,
          soulOf: (name) => t`${name}’s soul`
        }
      ),
    [botNames, projectNames, t]
  )
}
