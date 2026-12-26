import { memo } from 'react'

import { Pressable, View } from 'react-native'

import { useLingui } from '@lingui/react/macro'
import type { ChangedFileView, GitChangeKind } from '@mood-code/protocol'

import { Icon } from '@/components/icon'
import { Txt } from '@/components/text'
import { FONTS } from '@/theme/fonts'
import type { Palette } from '@/theme/palette'
import { useTheme } from '@/theme/use-theme'

import { LineCounts } from './line-counts'
import { CHANGE_LETTERS, fileName, folderOf, lineCounts } from './utils'

export function changeColor(theme: Palette, change: GitChangeKind) {
  switch (change) {
    case 'modified':
      return theme.warning
    case 'added':
    case 'untracked':
    case 'renamed':
      return theme.success
    case 'deleted':
    case 'conflicted':
      return theme.danger
  }
}

export type ChangedFile = Pick<ChangedFileView, 'path' | 'oldPath' | 'change' | 'added' | 'removed'>

type Props = {
  file: ChangedFile
  last: boolean
  onPress: (path: string) => void
  // Set in the commit sheet: the row toggles whether the file is committed.
  chosen?: boolean
}

export const ChangeRow = memo(function ChangeRow({ file, last, onPress, chosen }: Props) {
  const theme = useTheme()
  const { t } = useLingui()
  const counts = lineCounts(file)
  const folder = folderOf(file.path)
  const choosing = chosen !== undefined
  const oldPath = file.oldPath
  return (
    <Pressable
      onPress={() => onPress(file.path)}
      accessibilityRole={choosing ? 'checkbox' : 'button'}
      accessibilityState={choosing ? { checked: chosen } : undefined}
      accessibilityLabel={file.path}
      style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, minHeight: 52 }}>
        {choosing ? (
          <Icon
            name={chosen ? 'checkCircleFill' : 'circle'}
            size={22}
            color={chosen ? theme.tint : theme.textTertiary}
          />
        ) : null}
        <Txt
          variant='meta'
          weight='semibold'
          color={changeColor(theme, file.change)}
          style={{ minWidth: 14, textAlign: 'center', fontFamily: FONTS.mono }}
        >
          {CHANGE_LETTERS[file.change]}
        </Txt>
        <View
          style={{
            flex: 1,
            minWidth: 0,
            paddingVertical: 9,
            borderBottomWidth: last ? 0 : 0.5,
            borderBottomColor: theme.separator,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 8,
            alignSelf: 'stretch'
          }}
        >
          <View style={{ flex: 1, minWidth: 0 }}>
            <Txt variant='small' numberOfLines={1} style={{ fontFamily: FONTS.mono }}>
              {fileName(file.path)}
            </Txt>
            {folder || oldPath ? (
              <Txt variant='caption' tone='tertiary' numberOfLines={1} ellipsizeMode='head'>
                {oldPath ? t`from ${oldPath}` : folder}
              </Txt>
            ) : null}
          </View>
          {counts ? (
            <LineCounts added={counts.added} removed={counts.removed} />
          ) : (
            <Txt variant='caption' tone='tertiary'>
              {t`binary`}
            </Txt>
          )}
          {choosing ? null : <Icon name='chevronRight' size={12} color={theme.chevron} />}
        </View>
      </View>
    </Pressable>
  )
})
