import { Pressable, View } from 'react-native'

import { plural } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import type { WorktreeView } from '@mood-code/protocol'

import { Icon } from '@/components/icon'
import { Txt } from '@/components/text'
import { formatSize } from '@/lib/size'
import { useWorktrees, worktreeKey } from '@/stores/worktrees'
import { useTheme } from '@/theme/use-theme'

type Props = { worktree: WorktreeView; separator: boolean; onOpen: (worktree: WorktreeView) => void }

export function WorktreeRow({ worktree, separator, onOpen }: Props) {
  const theme = useTheme()
  const { t, i18n } = useLingui()
  const size = useWorktrees((state) => state.sizes[worktreeKey(worktree)])
  const { branch, base, folder, threads, uncommitted, unpushed, state, blocked, missing, kept } = worktree
  const hasWork = uncommitted > 0 || !worktree.merged
  const where = [
    base === null ? null : t`from ${base}`,
    threads.length === 0 ? t`no thread` : plural(threads.length, { one: '# thread', other: '# threads' }),
    kept ? t`kept` : null
  ].filter(Boolean)
  const facts =
    state.length > 0
      ? state
      : [
          uncommitted > 0 ? plural(uncommitted, { one: '# file not committed', other: '# files not committed' }) : null,
          unpushed > 0 ? plural(unpushed, { one: '# commit not pushed', other: '# commits not pushed' }) : null
        ].filter((fact) => fact !== null)
  return (
    <Pressable
      onPress={() => onOpen(worktree)}
      accessibilityRole='button'
      style={({ pressed }) => ({ backgroundColor: pressed ? theme.selected : 'transparent' })}
    >
      <View
        style={{ minHeight: 62, paddingLeft: 14, paddingRight: 16, paddingVertical: 11, flexDirection: 'row', gap: 12 }}
      >
        <View style={{ width: 18, alignItems: 'center', paddingTop: 2 }}>
          <Icon name='worktree' size={16} color={missing ? theme.textTertiary : theme.text} />
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          <Txt variant='meta' mono weight='medium' numberOfLines={2}>
            {branch ?? folder.split('/').pop() ?? folder}
          </Txt>
          <Txt variant='caption' tone='secondary' numberOfLines={2}>
            {where.join(' · ')}
          </Txt>
          {facts.length > 0 ? (
            <Txt variant='caption' color={hasWork ? theme.warning : theme.textSecondary} numberOfLines={3}>
              {facts.join(' · ')}
            </Txt>
          ) : null}
          {blocked === null ? null : (
            <Txt variant='caption' tone='secondary' numberOfLines={2}>
              {blocked}
            </Txt>
          )}
        </View>
        <Txt variant='caption' tone='secondary' mono maxFontSizeMultiplier={1.4} style={{ paddingTop: 2 }}>
          {size === undefined ? (missing ? '' : '…') : formatSize(size, i18n.locale)}
        </Txt>
        <Icon name='chevronRight' size={13} color={theme.chevron} weight='semibold' style={{ marginTop: 4 }} />
      </View>
      {separator ? <View style={{ height: 0.5, backgroundColor: theme.separator, marginLeft: 44 }} /> : null}
    </Pressable>
  )
}
