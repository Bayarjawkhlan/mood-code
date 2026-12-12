import { useBots } from '../store'
import { BotDialog } from './bot-dialog'

export const BotDialogs = () => {
  const isCreating = useBots((state) => state.isCreating)
  const editingId = useBots((state) => state.editingId)
  const editing = useBots((state) => state.bots.find((bot) => bot.id === state.editingId) ?? null)
  const setCreating = useBots((state) => state.setCreating)
  const setEditing = useBots((state) => state.setEditing)

  if (isCreating) return <BotDialog key='new' bot={null} onClose={() => setCreating(false)} />
  if (editingId !== null && editing)
    return <BotDialog key={editing.id} bot={editing} onClose={() => setEditing(null)} />
  return null
}
