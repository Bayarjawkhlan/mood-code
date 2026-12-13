import { Txt } from '@/components/text'
import { useTheme } from '@/theme/use-theme'

export function Wordmark() {
  const theme = useTheme()
  return (
    <Txt variant='brand' weight='semibold' color={theme.text} style={{ letterSpacing: -0.4 }}>
      Mood{' '}
      <Txt variant='brand' weight='medium' tone='secondary'>
        Code
      </Txt>
    </Txt>
  )
}
