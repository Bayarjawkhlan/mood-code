import type { CSSProperties } from 'react'
import { PhoneFrame } from '@/components/phone-frame'
import { SHOTS, shotFiles, shotSizes, srcSet } from '@/lib/shots'
import type { ShotFiles, ShotId } from '@/lib/shots'

const FORMATS = ['avif', 'webp'] as const
const NARROW = '(max-width: 639px)'

// A percentage radius follows the picture as it scales; the two values keep the corner round on a non-square box.
const windowRadius = (files: ShotFiles): CSSProperties | undefined =>
  files.radius
    ? ({
        '--shot-radius': `${(files.radius / files.width) * 100}% / ${(files.radius / files.height) * 100}%`
      } as CSSProperties)
    : undefined

export const Screenshot = ({
  id,
  priority = false,
  sizes,
  className,
  frameClassName
}: {
  id: ShotId
  priority?: boolean
  sizes?: string
  className?: string
  frameClassName?: string
}) => {
  const shot = SHOTS[id]
  const files = shotFiles(id)
  const phone = shot.device === 'phone'

  const picture = (
    <picture>
      {FORMATS.map((format) =>
        files.narrow ? (
          <source
            key={`narrow-${format}`}
            media={NARROW}
            type={`image/${format}`}
            srcSet={srcSet(`${id}-narrow`, { ...files.narrow, v: files.v }, format)}
            sizes='calc(100vw - 40px)'
            width={files.narrow.width}
            height={files.narrow.height}
          />
        ) : null
      )}
      {FORMATS.map((format) => (
        <source
          key={format}
          type={`image/${format}`}
          srcSet={srcSet(id, files, format)}
          sizes={sizes ?? shotSizes(shot.display)}
        />
      ))}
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
  )

  return (
    <div className={className} data-shot={id}>
      {phone ? (
        <PhoneFrame className={frameClassName}>{picture}</PhoneFrame>
      ) : (
        <div className='shot-window' data-narrow={files.narrow ? '' : undefined} style={windowRadius(files)}>
          {picture}
        </div>
      )}
    </div>
  )
}
