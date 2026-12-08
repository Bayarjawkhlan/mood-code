import { useLingui } from '@lingui/react/macro'
import { Dialog as DialogPrimitive } from 'radix-ui'
import { Button } from '@/components/ui/button'
import { Dialog, DialogDescription, DialogOverlay, DialogPortal, DialogTitle } from '@/components/ui/dialog'
import { ChevronLeftIcon, ChevronRightIcon, XIcon } from 'lucide-react'
import type { ChipImage } from '../utils'

type ImageViewerProps = {
  images: ReadonlyArray<ChipImage>
  index: number | null
  onIndexChange: (index: number) => void
  onClose: () => void
}

export const ImageViewer = ({ images, index, onIndexChange, onClose }: ImageViewerProps) => {
  const { t } = useLingui()

  const count = images.length
  const shown = index === null ? -1 : Math.min(index, count - 1)
  const image = images[shown]

  const handleStep = (step: number) => {
    if (count > 1) onIndexChange((shown + step + count) % count)
  }

  const handleKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === 'ArrowLeft') handleStep(-1)
    else if (event.key === 'ArrowRight') handleStep(1)
    else return
    event.preventDefault()
  }

  const handleOpenChange = (isOpen: boolean) => {
    if (!isOpen) onClose()
  }

  const position = `${shown + 1}/${count}`
  const name = image?.name ?? ''
  return (
    <Dialog open={image !== undefined} onOpenChange={handleOpenChange}>
      <DialogPortal>
        <DialogOverlay className='bg-black/85' />
        <DialogPrimitive.Content
          onKeyDown={handleKeyDown}
          onClick={(event) => {
            if (event.target instanceof HTMLElement && event.target.dataset.backdrop !== undefined) onClose()
          }}
          data-backdrop
          className='fixed inset-0 z-50 flex flex-col items-center justify-center gap-3 p-6 outline-none data-open:animate-in data-open:fade-in-0'
        >
          <DialogTitle className='sr-only'>{name}</DialogTitle>
          <DialogDescription className='sr-only'>{t`Image ${position}`}</DialogDescription>
          <div data-backdrop className='flex min-h-0 w-full flex-1 items-center justify-center'>
            {image ? (
              <img
                src={image.previewUrl}
                alt={image.name}
                draggable={false}
                className='max-h-full max-w-full rounded-md object-contain select-none'
              />
            ) : null}
          </div>
          <div className='flex max-w-full items-center gap-3 text-sm text-white/85'>
            <Button
              type='button'
              variant='ghost'
              size='icon-sm'
              aria-label={t`Previous image`}
              disabled={count < 2}
              onClick={() => handleStep(-1)}
              className='rounded-full text-white hover:bg-white/15 hover:text-white'
            >
              <ChevronLeftIcon />
            </Button>
            <span className='min-w-0 truncate'>{name}</span>
            <span className='shrink-0 text-white/60 tabular-nums'>{position}</span>
            <Button
              type='button'
              variant='ghost'
              size='icon-sm'
              aria-label={t`Next image`}
              disabled={count < 2}
              onClick={() => handleStep(1)}
              className='rounded-full text-white hover:bg-white/15 hover:text-white'
            >
              <ChevronRightIcon />
            </Button>
          </div>
          <DialogPrimitive.Close asChild>
            <Button
              type='button'
              variant='ghost'
              size='icon-sm'
              aria-label={t`Close`}
              className='absolute top-4 right-4 rounded-full text-white hover:bg-white/15 hover:text-white'
            >
              <XIcon />
            </Button>
          </DialogPrimitive.Close>
        </DialogPrimitive.Content>
      </DialogPortal>
    </Dialog>
  )
}
