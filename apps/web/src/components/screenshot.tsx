import type { ReactNode } from 'react'
import { PhoneFrame } from '@/components/phone-frame'
import { SHOTS, shotFiles, shotSizes, srcSet } from '@/lib/shots'
import type { ShotId } from '@/lib/shots'

// Until a shot is captured and encoded (scripts/shots/encode.ts), its slot shows the HTML stand-in instead,
// marked data-ui as a drawn UI fragment for the design checker.
export const Screenshot = ({
  id,
  standIn,
  priority = false,
  sizes,
  className,
  standInGrows = false,
  frameClassName
}: {
  id: ShotId
  standIn: ReactNode
  priority?: boolean
  sizes?: string
  className?: string
  standInGrows?: boolean
  frameClassName?: string
}) => {
  const shot = SHOTS[id]
  const files = shotFiles(id)
  const phone = shot.device === 'phone'

  const picture = files ? (
    <picture>
      <source type='image/avif' srcSet={srcSet(id, files, 'avif')} sizes={sizes ?? shotSizes(shot.display)} />
      <source type='image/webp' srcSet={srcSet(id, files, 'webp')} sizes={sizes ?? shotSizes(shot.display)} />
      <img
        src={`/shots/${id}-1x.webp?v=${files.v}`}
        width={files.width}
        height={files.height}
        alt={shot.alt}
        loading={priority ? undefined : 'lazy'}
        fetchPriority={priority ? 'high' : undefined}
        decoding={priority ? undefined : 'async'}
        className={phone ? 'size-full object-cover' : 'h-auto w-full'}
      />
    </picture>
  ) : null

  if (phone) {
    return (
      <div className={className} data-shot={id}>
        <PhoneFrame className={frameClassName}>
          {picture ?? (
            <div role='img' aria-label={shot.alt} data-ui='' className='flex min-h-0 flex-1 flex-col'>
              {standIn}
            </div>
          )}
        </PhoneFrame>
      </div>
    )
  }

  return (
    <div className={className} data-shot={id}>
      {picture ?? (
        <div
          role='img'
          aria-label={shot.alt}
          data-ui=''
          className={standInGrows ? undefined : 'lg:aspect-[16/10] lg:*:h-full'}
        >
          {standIn}
        </div>
      )}
    </div>
  )
}
