import { Trans } from '@lingui/react/macro'
import { useState } from 'react'
import type { ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import type { Bot } from '@/lib/ipc'
import { FolderXIcon } from 'lucide-react'
import { findBotFolder, makeBotFolder } from '../file-drafts'
import { useBots } from '../store'
import { DeleteBotDialog } from './delete-bot-dialog'

export const LostFolder = ({ bot }: { bot: Bot }) => {
  const hasDrafts = useBots((state) => state.fileDrafts[bot.id] !== undefined)

  const [isBusy, setIsBusy] = useState(false)
  const [isDeleting, setIsDeleting] = useState(false)

  const run = async (task: (bot: Bot) => Promise<void>) => {
    setIsBusy(true)
    await task(bot)
    setIsBusy(false)
  }

  const name = bot.name
  return (
    <div className='h-full overflow-y-auto'>
      <div className='mx-auto flex max-w-xl flex-col gap-5 px-6 py-8'>
        <header className='flex flex-col gap-2'>
          <h1 className='flex items-center gap-2 text-lg font-medium'>
            <FolderXIcon aria-hidden className='size-5 shrink-0 text-warn' />
            <Trans>{name}’s folder is gone</Trans>
          </h1>
          <p className='text-[13.5px] text-fg2'>
            <Trans>
              It held who {name} is, what it learned and its skills. Until it is back, {name} works without them. Its
              triggers, access, board and chats are still here.
            </Trans>
          </p>
          <p className='flex flex-col gap-1'>
            <span className='label'>
              <Trans>It was here</Trans>
            </span>
            <span className='font-mono text-[12px] break-all text-fg2 select-text'>{bot.folder}</span>
          </p>
        </header>
        <div className='flex flex-col border-t border-line'>
          <Choice
            action={
              <Button size='sm' disabled={isBusy} onClick={() => void run(findBotFolder)}>
                <Trans>Find it…</Trans>
              </Button>
            }
          >
            <Trans>
              Choose the folder where it is now, and it moves back here. If it is in the Trash, use Put Back in Finder.
            </Trans>
          </Choice>
          <Choice
            action={
              <Button size='sm' variant='secondary' disabled={isBusy} onClick={() => void run(makeBotFolder)}>
                <Trans>Make a new one</Trans>
              </Button>
            }
          >
            {hasDrafts ? (
              <Trans>Starts with an empty soul and memory and no skills. Your unsaved edits are still here.</Trans>
            ) : (
              <Trans>Starts with an empty soul and memory and no skills.</Trans>
            )}
          </Choice>
          <Choice
            action={
              <Button size='sm' variant='destructive' disabled={isBusy} onClick={() => setIsDeleting(true)}>
                <Trans>Delete {name}…</Trans>
              </Button>
            }
          >
            <Trans>Its chats, board and triggers go too. Its workers stay as threads.</Trans>
          </Choice>
        </div>
      </div>
      {isDeleting ? <DeleteBotDialog bot={bot} onClose={() => setIsDeleting(false)} /> : null}
    </div>
  )
}

const Choice = ({ action, children }: { action: ReactNode; children: ReactNode }) => (
  <div className='flex items-start gap-4 border-b border-line py-3'>
    <div className='w-36 shrink-0'>{action}</div>
    <p className='min-w-0 flex-1 pt-1 text-[13px] text-fg2'>{children}</p>
  </div>
)
