import { createElement } from 'react'
import type { ReactNode } from 'react'
import type { Thread } from '@/features/workspace/types'
import { BotAvatar } from './components/bot-avatar'
import { faceOf } from './faces'
import { useBots } from './store'
import { wantsNotice } from './views'

type Notice = { title: string; icon?: ReactNode }

// Null when the thread's bot is set to stay quiet about this. The system's own notifications cannot show a face.
export const noticeOf = (thread: Thread, needsYou: boolean): Notice | null => {
  const bot = useBots.getState().bots.find((item) => item.id === thread.bot?.botId)
  if (!bot) return { title: thread.title }
  if (!wantsNotice(bot.notify, needsYou)) return null
  return {
    title: thread.bot?.role === 'worker' ? `${bot.name} · ${thread.title}` : bot.name,
    icon: createElement(BotAvatar, { face: faceOf(bot) })
  }
}
