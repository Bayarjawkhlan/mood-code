import { useLingui } from '@lingui/react/macro'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { cn } from '@/lib/utils'
import { XIcon } from 'lucide-react'
import type { ChipImage } from '../utils'

type ThumbnailImage = ChipImage & { id: string }

type ImageThumbnailsProps = {
  images: ReadonlyArray<ThumbnailImage>
  className?: string
  onOpen: (index: number) => void
  onRemove?: (id: string) => void
}

export const ImageThumbnails = ({ images, className, onOpen, onRemove }: ImageThumbnailsProps) => {
  const { t } = useLingui()

  return (
    <ul className={cn('flex flex-wrap gap-2', className)} aria-label={t`Attached images`}>
      {images.map((image, index) => {
        const name = image.name
        return (
          <li
            key={image.id}
            title={image.name}
            className='group/thumb relative size-14 overflow-hidden rounded-lg border bg-background'
          >
            <button
              type='button'
              aria-label={t`Open ${name}`}
              onClick={() => onOpen(index)}
              className='size-full cursor-zoom-in focus-visible:outline-2 focus-visible:outline-ring'
            >
              <img src={image.previewUrl} alt={image.name} className='size-full object-cover' draggable={false} />
            </button>
            {onRemove ? (
              <IconTooltip label={t`Remove image`} side='top'>
                <button
                  type='button'
                  aria-label={t`Remove ${name}`}
                  onClick={() => onRemove(image.id)}
                  className='absolute top-1 right-1 flex size-4.5 items-center justify-center rounded-full bg-background/85 text-foreground opacity-80 ring-1 ring-border transition-opacity group-hover/thumb:opacity-100 hover:bg-background focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-ring'
                >
                  <XIcon className='size-3' />
                </button>
              </IconTooltip>
            ) : null}
          </li>
        )
      })}
    </ul>
  )
}
