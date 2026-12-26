import type { ComponentProps } from 'react'

import { Txt } from '@/components/text'
import { useTheme } from '@/theme/use-theme'

type Part = { text: string; isMatch?: boolean }
type Props = Omit<ComponentProps<typeof Txt>, 'children'> & { parts: readonly Part[] }

export function MarkedText({ parts, ...text }: Props) {
  const theme = useTheme()
  return (
    <Txt {...text}>
      {parts.map((part, index) =>
        part.isMatch ? (
          <Txt
            key={index}
            {...text}
            weight='semibold'
            tone='primary'
            style={{ backgroundColor: theme.tintMuted, color: theme.text }}
          >
            {part.text}
          </Txt>
        ) : (
          part.text
        )
      )}
    </Txt>
  )
}
