import { type ReactNode, useEffect, useState } from 'react'

import { ActivityIndicator, Alert, FlatList, Pressable, View } from 'react-native'

import { useLingui } from '@lingui/react/macro'
import {
  type ComposerCommandView,
  type ComposerTarget,
  type FileMatch,
  MAX_FILE_SEARCH_QUERY_CHARS
} from '@mood-code/protocol'
import * as Haptics from 'expo-haptics'

import { Icon } from '@/components/icon'
import { Txt } from '@/components/text'
import { errorMessage, request } from '@/connection/session'
import { type ComposerToken, matchCommands } from '@/features/chat/tokens'
import { FileIcon } from '@/features/files/file-icon'
import { fileName, folderOf } from '@/features/git/utils'
import { activeDesktop } from '@/stores/connection'
import { HAIRLINE, RADIUS } from '@/theme/identity'
import { useTheme } from '@/theme/use-theme'

const ROW = 52
const MAX_ROWS_HEIGHT = 5.5 * ROW
const GAP = 8
const SEARCH_DELAY_MS = 120
const FILE_LIMIT = 30

type Listed<T> = { items: T[] | null; problem: string | null }

// The last list of a thread shows at once while a fresh one is fetched.
const knownCommands = new Map<string, ComposerCommandView[]>()

function commandsKey(target: ComposerTarget) {
  return `${activeDesktop()?.id ?? ''} ${JSON.stringify(target)}`
}

function useCommands(target: ComposerTarget): Listed<ComposerCommandView> {
  const [listed, setListed] = useState<Listed<ComposerCommandView>>(() => ({
    items: knownCommands.get(commandsKey(target)) ?? null,
    problem: null
  }))
  useEffect(() => {
    let live = true
    request({ type: 'listComposerCommands', target }).then(
      ({ commands }) => {
        knownCommands.set(commandsKey(target), commands)
        if (live) setListed({ items: commands, problem: null })
      },
      (error: unknown) => {
        if (live) setListed((current) => ({ ...current, problem: errorMessage(error) }))
      }
    )
    return () => {
      live = false
    }
  }, [target])
  return listed
}

function useFiles(target: ComposerTarget, query: string): Listed<FileMatch> {
  const [listed, setListed] = useState<Listed<FileMatch>>({ items: null, problem: null })
  useEffect(() => {
    if (query.length > MAX_FILE_SEARCH_QUERY_CHARS) return
    let live = true
    const timer = setTimeout(() => {
      request({ type: 'searchFiles', target, query, limit: FILE_LIMIT }).then(
        ({ files }) => {
          if (live) setListed({ items: files, problem: null })
        },
        (error: unknown) => {
          if (live) setListed({ items: null, problem: errorMessage(error) })
        }
      )
    }, SEARCH_DELAY_MS)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [target, query])
  return listed
}

type RowProps = {
  icon: ReactNode
  title: string
  hint?: string | null
  detail: string
  detailMode?: 'head' | 'tail'
  tag?: string
  busy?: boolean
  onPress: () => void
}

function Row({ icon, title, hint, detail, detailMode = 'tail', tag, busy, onPress }: RowProps) {
  const theme = useTheme()
  return (
    <Pressable
      onPress={onPress}
      disabled={busy}
      accessibilityRole='button'
      accessibilityLabel={[title, tag, detail].filter(Boolean).join(', ')}
      style={({ pressed }) => ({
        minHeight: ROW,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        paddingHorizontal: 14,
        paddingVertical: 7,
        backgroundColor: pressed ? theme.selected : 'transparent'
      })}
    >
      <View style={{ width: 22, alignItems: 'center' }}>{icon}</View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Txt variant='small' mono numberOfLines={1}>
          {title}
          {hint ? <Txt variant='small' mono tone='tertiary'>{` ${hint}`}</Txt> : null}
        </Txt>
        {detail ? (
          <Txt variant='caption' tone='secondary' numberOfLines={1} ellipsizeMode={detailMode}>
            {detail}
          </Txt>
        ) : null}
      </View>
      {busy ? (
        <ActivityIndicator size='small' color={theme.textSecondary} />
      ) : tag ? (
        <Txt variant='label' tone='tertiary'>
          {tag}
        </Txt>
      ) : null}
    </Pressable>
  )
}

function Frame({ height, children }: { height: number; children: ReactNode }) {
  const theme = useTheme()
  return (
    <View
      style={{
        position: 'absolute',
        left: 0,
        right: 0,
        bottom: '100%',
        marginBottom: GAP,
        maxHeight: Math.min(MAX_ROWS_HEIGHT, height - GAP),
        borderRadius: RADIUS,
        borderWidth: HAIRLINE,
        borderColor: theme.line2,
        backgroundColor: theme.panel,
        boxShadow: theme.shadow,
        overflow: 'hidden'
      }}
    >
      {children}
    </View>
  )
}

function Message({ text, loading }: { text: string; loading?: boolean }) {
  const theme = useTheme()
  return (
    <View
      style={{ minHeight: ROW, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14 }}
      accessibilityLiveRegion='polite'
    >
      {loading ? <ActivityIndicator size='small' color={theme.textSecondary} /> : null}
      <Txt variant='small' tone='secondary' style={{ flex: 1 }}>
        {text}
      </Txt>
    </View>
  )
}

type MenuProps = { target: ComposerTarget; query: string; height: number; onInsert: (text: string) => void }

function CommandMenu({ target, query, height, onInsert }: MenuProps) {
  const theme = useTheme()
  const { t } = useLingui()
  const { items, problem } = useCommands(target)
  const [reading, setReading] = useState<string | null>(null)
  const matches = matchCommands(items ?? [], query)

  const pick = async (command: ComposerCommandView) => {
    void Haptics.selectionAsync()
    if (!command.inserts) {
      onInsert(`/${command.name}`)
      return
    }
    setReading(command.name)
    try {
      onInsert((await request({ type: 'readComposerCommand', target, name: command.name })).text)
    } catch (error) {
      Alert.alert(t`Could not read the prompt`, errorMessage(error))
    } finally {
      setReading(null)
    }
  }

  if (matches.length === 0) {
    const text = items ? t`No command matches.` : (problem ?? t`Loading the commands…`)
    return (
      <Frame height={height}>
        <Message text={text} loading={!items && !problem} />
      </Frame>
    )
  }
  return (
    <Frame height={height}>
      <FlatList
        data={matches}
        keyExtractor={(command) => command.name}
        keyboardShouldPersistTaps='always'
        renderItem={({ item }) => (
          <Row
            icon={<Icon name={item.kind === 'skill' ? 'skill' : 'terminal'} size={15} color={theme.textSecondary} />}
            title={`/${item.name}`}
            hint={item.argumentHint}
            detail={item.description}
            tag={item.kind === 'skill' ? t`Skill` : t`Command`}
            busy={reading === item.name}
            onPress={() => void pick(item)}
          />
        )}
      />
    </Frame>
  )
}

function FileMenu({ target, query, height, onInsert }: MenuProps) {
  const theme = useTheme()
  const { items, problem } = useFiles(target, query)

  // An @ may also just be an @, so with nothing found the menu stays out of the way.
  if (!items || items.length === 0) {
    return problem ? (
      <Frame height={height}>
        <Message text={problem} />
      </Frame>
    ) : null
  }
  return (
    <Frame height={height}>
      <FlatList
        data={items}
        keyExtractor={(file) => file.path}
        keyboardShouldPersistTaps='always'
        renderItem={({ item }) => (
          <Row
            icon={
              item.kind === 'directory' ? (
                <Icon name='folder' size={16} color={theme.textSecondary} />
              ) : (
                <FileIcon name={fileName(item.path)} size={16} />
              )
            }
            title={fileName(item.path)}
            detail={folderOf(item.path)}
            detailMode='head'
            onPress={() => {
              void Haptics.selectionAsync()
              onInsert(item.mention)
            }}
          />
        )}
      />
    </Frame>
  )
}

type Props = Omit<MenuProps, 'query'> & { token: ComposerToken }

export function ComposerMenu({ token, ...props }: Props) {
  return token.kind === 'command' ? (
    <CommandMenu query={token.query} {...props} />
  ) : (
    <FileMenu query={token.query} {...props} />
  )
}
