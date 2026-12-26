import type { BotHomeView, BotView } from '@mood-code/protocol'
import { create } from 'zustand'

type BotsState = {
  // Null until the desktop answered, and for good when it has no bots.v1.
  bots: BotView[] | null
  homes: Record<string, BotHomeView>
  homeErrors: Record<string, string>
  pictures: Record<string, string>
}

const EMPTY: BotsState = { bots: null, homes: {}, homeErrors: {}, pictures: {} }

export const useBots = create<BotsState>(() => EMPTY)

export function setBots(bots: BotView[]) {
  const known = new Set(bots.map((bot) => bot.id))
  useBots.setState((state) => ({
    bots,
    homes: Object.fromEntries(Object.entries(state.homes).filter(([botId]) => known.has(botId)))
  }))
}

export function patchBot(id: string, patch: Partial<BotView>) {
  useBots.setState((state) => ({
    bots: state.bots?.map((bot) => (bot.id === id ? { ...bot, ...patch } : bot)) ?? null
  }))
}

export function setBotHome(home: BotHomeView) {
  useBots.setState((state) => {
    const { [home.botId]: _solved, ...homeErrors } = state.homeErrors
    return { homes: { ...state.homes, [home.botId]: home }, homeErrors }
  })
}

export function setBotHomeError(botId: string, message: string) {
  useBots.setState((state) => ({ homeErrors: { ...state.homeErrors, [botId]: message } }))
}

export function patchBotHome(botId: string, change: (home: BotHomeView) => BotHomeView) {
  useBots.setState((state) => {
    const home = state.homes[botId]
    return home ? { homes: { ...state.homes, [botId]: change(home) } } : state
  })
}

export function setBotPicture(pictureId: string, dataUrl: string) {
  useBots.setState((state) => ({ pictures: { ...state.pictures, [pictureId]: dataUrl } }))
}

export function botOf(id: string | undefined) {
  return useBots.getState().bots?.find((bot) => bot.id === id)
}

export function useBot(id: string | undefined) {
  return useBots((state) => state.bots?.find((bot) => bot.id === id))
}

export function useBotHome(id: string) {
  return useBots((state) => state.homes[id])
}

export function resetBots() {
  useBots.setState(EMPTY)
}
