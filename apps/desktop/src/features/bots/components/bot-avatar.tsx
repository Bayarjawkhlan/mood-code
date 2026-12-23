import type { Face } from '@/lib/ipc'
import { cn } from '@/lib/utils'
import { BotFace } from './bot-face'

const SIZES = { sm: 'size-4', md: 'size-5', lg: 'size-7', rail: 'size-8', xl: 'size-11', '2xl': 'size-14' } as const

type BotAvatarProps = { face: Face; size?: keyof typeof SIZES; className?: string }

export const BotAvatar = ({ face, size = 'sm', className }: BotAvatarProps) =>
  face.type === 'picture' ? (
    <img
      src={face.dataUrl}
      alt=''
      draggable={false}
      className={cn('shrink-0 rounded-[3px] object-cover', SIZES[size], className)}
    />
  ) : (
    <BotFace character={face.character} color={face.color} className={cn(SIZES[size], className)} />
  )
