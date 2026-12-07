import { useLingui } from '@lingui/react/macro'
import { XIcon } from 'lucide-react'

import { IconTooltip } from '@/features/shortcuts/components/icon-button'

import type { ComposerImage } from '../types'

type ImageThumbnailsProps = {
  images: Array<ComposerImage>
  onRemove: (id: string) => void
}

export const ImageThumbnails = ({ images, onRemove }: ImageThumbnailsProps) => {
  const { t } = useLingui()

  return (
    <ul className="flex flex-wrap gap-2 px-3 pt-3" aria-label={t`Attached images`}>
      {images.map((image) => {
        const name = image.name
        return (
          <li
            key={image.id}
            title={image.name}
            className="group/thumb relative size-14 overflow-hidden rounded-lg border bg-background"
          >
            <img src={image.previewUrl} alt={image.name} className="size-full object-cover" draggable={false} />
            <IconTooltip label={t`Remove image`} side="top">
              <button
                type="button"
                aria-label={t`Remove ${name}`}
                onClick={() => onRemove(image.id)}
                className="absolute top-1 right-1 flex size-4.5 items-center justify-center rounded-full bg-background/85 text-foreground opacity-80 ring-1 ring-border transition-opacity group-hover/thumb:opacity-100 hover:bg-background focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-ring"
              >
                <XIcon className="size-3" />
              </button>
            </IconTooltip>
          </li>
        )
      })}
    </ul>
  )
}
