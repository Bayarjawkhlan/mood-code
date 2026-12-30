import { Trans } from '@lingui/react/macro'
import { FolderIcon } from 'lucide-react'
import { chooseMusicFolder } from '../utils'

export const AddMusicButton = () => (
  <button
    type='button'
    onClick={() => void chooseMusicFolder()}
    className='flex h-8 w-full items-center gap-2 rounded-[3px] px-1.5 text-left text-[13px] text-muted-foreground focus-ring hover:bg-raise/60 hover:text-foreground'
  >
    <FolderIcon className='size-4 shrink-0' />
    <span className='truncate'>
      <Trans>Add your music</Trans>
    </span>
  </button>
)
