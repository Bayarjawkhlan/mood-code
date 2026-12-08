import type { ComponentProps } from 'react'

type Props = ComponentProps<'img'> & { src: string; alt: string; width: number; height: number; cropOnPhone?: boolean }

export const Screenshot = ({ className, style, cropOnPhone = false, ...props }: Props) => (
  <div
    className={`overflow-hidden rounded-xl border bg-card shadow-[0_24px_64px_-24px_rgb(0_0_0/0.6)] ${className ?? ''}`}
    style={style}
  >
    <img
      decoding='async'
      className={`block h-auto ${cropOnPhone ? 'w-[190%] max-w-none sm:w-full sm:max-w-full' : 'w-full'}`}
      {...props}
    />
  </div>
)
