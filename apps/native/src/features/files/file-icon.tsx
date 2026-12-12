import { View } from 'react-native'

import { Icon } from '@/components/icon'
import { Txt } from '@/components/text'
import { useTheme } from '@/theme/use-theme'

const CODE = new Set([
  'ts',
  'tsx',
  'js',
  'jsx',
  'mjs',
  'cjs',
  'mts',
  'rs',
  'py',
  'css',
  'html',
  'swift',
  'kt',
  'go',
  'sh'
])
const DATA = new Set(['json', 'jsonc', 'yaml', 'yml', 'toml', 'lock'])
const IMAGES = new Set(['png', 'jpg', 'jpeg', 'gif', 'svg', 'webp', 'ico', 'icns'])

export function FileIcon({ name, size = 17 }: { name: string; size?: number }) {
  const theme = useTheme()
  const lower = name.toLowerCase()
  const extension = lower.includes('.') ? (lower.split('.').pop() ?? '') : ''
  if (lower === 'claude.md') return <Icon name='asterisk' size={size} color={theme.brandClaude} weight='bold' />
  if (lower === 'agents.md') return <Icon name='terminalCircle' size={size} color={theme.textSecondary} />
  if (lower.startsWith('.git')) return <Icon name='diamond' size={size - 1} color={theme.fileGit} />
  if (extension === 'md' || extension === 'mdx')
    return (
      <View style={{ width: size + 8, alignItems: 'center' }}>
        <Txt
          weight='semibold'
          numberOfLines={1}
          color={theme.fileMarkdown}
          style={{ fontSize: size - 5, lineHeight: size, letterSpacing: -0.5 }}
        >
          M↓
        </Txt>
      </View>
    )
  if (CODE.has(extension)) return <Icon name='code' size={size - 2} color={theme.fileCode} weight='semibold' />
  if (DATA.has(extension)) return <Icon name='braces' size={size - 1} color={theme.warning} />
  if (IMAGES.has(extension)) return <Icon name='photo' size={size - 1} color={theme.textSecondary} />
  return <Icon name='docFill' size={size - 1} color={theme.textTertiary} />
}
