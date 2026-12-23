import { useBots } from '../store'
import { CreateBotDialog } from './create-bot-dialog'
import { ExportBotDialog } from './export-bot-dialog'
import { ImportBotDialog } from './import-bot-dialog'
import { ReviewBotDialog } from './review-bot-dialog'
import { TemplateGallery } from './template-gallery'

export const BotDialogs = () => {
  const dialog = useBots((state) => state.dialog)
  const bots = useBots((state) => state.bots)
  const setDialog = useBots((state) => state.setDialog)

  const handleClose = () => setDialog(null)

  switch (dialog?.kind) {
    case undefined:
      return null
    case 'gallery':
      return <TemplateGallery onClose={handleClose} />
    case 'create':
      return <CreateBotDialog source={dialog.source} onClose={handleClose} />
    case 'import':
      return <ImportBotDialog onClose={handleClose} />
    case 'review':
      return <ReviewBotDialog found={dialog.found} from={dialog.from} onClose={handleClose} />
    case 'export': {
      const bot = bots.find((item) => item.id === dialog.botId)
      return bot ? <ExportBotDialog bot={bot} onClose={handleClose} /> : null
    }
  }
}
