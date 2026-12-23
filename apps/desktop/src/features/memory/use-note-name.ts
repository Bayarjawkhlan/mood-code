import { useLingui } from '@lingui/react/macro'
import { useShallow } from 'zustand/react/shallow'
import { useCallback } from 'react'
import { useBots } from '@/features/bots/store'
import { withBotName } from './tree'

export const useNoteName = () => {
  const { t } = useLingui()
  const botNames = useBots(useShallow((state) => Object.fromEntries(state.bots.map((bot) => [bot.handle, bot.name]))))

  return useCallback(
    <T extends { path: string; title: string; label?: string }>(note: T) =>
      withBotName(note, botNames, (name) => t`${name}’s memory`),
    [botNames, t]
  )
}
