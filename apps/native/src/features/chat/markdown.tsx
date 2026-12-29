import { type ReactNode, createContext, memo, useContext } from 'react'

import { Linking, ScrollView, View } from 'react-native'

import { Txt } from '@/components/text'
import { CodeBlock } from '@/features/chat/code-block'
import { type Table, columnWidths, tableAt } from '@/features/chat/table'
import { FONTS } from '@/theme/fonts'
import { useTheme } from '@/theme/use-theme'

type Block =
  | { type: 'paragraph'; text: string }
  | { type: 'heading'; level: number; text: string }
  | { type: 'code'; language: string; code: string }
  | { type: 'list'; ordered: boolean; items: { depth: number; marker: string; text: string }[] }
  | { type: 'quote'; text: string }
  | { type: 'rule' }
  | { type: 'table'; table: Table }

const FENCE = /^\s*(```|~~~)\s*([\w+#.-]*)/
const HEADING = /^(#{1,6})\s+(.*)$/
const LIST_ITEM = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/
const RULE = /^\s*([-*_])(\s*\1){2,}\s*$/

function parseBlocks(source: string): Block[] {
  const lines = source.replace(/\r\n?/g, '\n').split('\n')
  const blocks: Block[] = []
  let paragraph: string[] = []

  const flush = () => {
    if (paragraph.length > 0) blocks.push({ type: 'paragraph', text: paragraph.join('\n') })
    paragraph = []
  }

  for (let index = 0; index < lines.length; index++) {
    const line = lines[index] ?? ''
    const fence = FENCE.exec(line)
    if (fence) {
      flush()
      const marker = fence[1] ?? '```'
      const body: string[] = []
      index++
      while (index < lines.length && !(lines[index] ?? '').trimStart().startsWith(marker)) {
        body.push(lines[index] ?? '')
        index++
      }
      blocks.push({ type: 'code', language: fence[2] ?? '', code: body.join('\n') })
      continue
    }
    if (line.trim() === '') {
      flush()
      continue
    }
    const heading = HEADING.exec(line)
    if (heading) {
      flush()
      blocks.push({ type: 'heading', level: heading[1]?.length ?? 1, text: heading[2] ?? '' })
      continue
    }
    if (RULE.test(line)) {
      flush()
      blocks.push({ type: 'rule' })
      continue
    }
    const table = tableAt(lines, index)
    if (table) {
      flush()
      blocks.push({ type: 'table', table })
      index = table.end - 1
      continue
    }
    const item = LIST_ITEM.exec(line)
    if (item) {
      flush()
      const ordered = /\d/.test(item[2] ?? '')
      const last = blocks[blocks.length - 1]
      const entry = { depth: Math.floor((item[1]?.length ?? 0) / 2), marker: item[2] ?? '-', text: item[3] ?? '' }
      if (last?.type === 'list') last.items.push(entry)
      else blocks.push({ type: 'list', ordered, items: [entry] })
      continue
    }
    const previous = blocks[blocks.length - 1]
    if (paragraph.length === 0 && previous?.type === 'list' && /^\s{2,}\S/.test(line)) {
      const lastItem = previous.items[previous.items.length - 1]
      if (lastItem) lastItem.text += ` ${line.trim()}`
      continue
    }
    if (line.startsWith('>')) {
      flush()
      const text = line.replace(/^>\s?/, '')
      if (previous?.type === 'quote') previous.text += `\n${text}`
      else blocks.push({ type: 'quote', text })
      continue
    }
    paragraph.push(line)
  }
  flush()
  return blocks
}

type Span = { text: string; bold?: boolean; italic?: boolean; code?: boolean; strike?: boolean; href?: string }

const INLINE =
  /(`+)([^`]|[^`][\s\S]*?[^`])\1(?!`)|\*\*([\s\S]+?)\*\*|__([\s\S]+?)__|~~([\s\S]+?)~~|\[([^\]]+)\]\(([^)\s]+)\)|(?<![\w*])\*(?!\s)([^*]+?)\*(?!\w)|(?<!\w)_(?!\s)([^_]+?)_(?!\w)/g

function parseInline(text: string, inherited: Omit<Span, 'text'> = {}): Span[] {
  const spans: Span[] = []
  let last = 0
  for (const match of text.matchAll(INLINE)) {
    const at = match.index
    if (at > last) spans.push({ ...inherited, text: text.slice(last, at) })
    if (match[2] !== undefined) spans.push({ ...inherited, text: match[2], code: true })
    else if (match[3] !== undefined || match[4] !== undefined)
      spans.push(...parseInline(match[3] ?? match[4] ?? '', { ...inherited, bold: true }))
    else if (match[5] !== undefined) spans.push(...parseInline(match[5], { ...inherited, strike: true }))
    else if (match[6] !== undefined) spans.push(...parseInline(match[6], { ...inherited, href: match[7] }))
    else if (match[8] !== undefined || match[9] !== undefined)
      spans.push(...parseInline(match[8] ?? match[9] ?? '', { ...inherited, italic: true }))
    last = at + match[0].length
  }
  if (last < text.length) spans.push({ ...inherited, text: text.slice(last) })
  return spans
}

function openLink(href: string) {
  if (/^https?:\/\//i.test(href)) void Linking.openURL(href)
}

export const LinkContext = createContext(openLink)

function Inline({ text }: { text: string }) {
  const theme = useTheme()
  const onLink = useContext(LinkContext)
  return parseInline(text).map((span, index) => {
    const style = {
      fontFamily: span.code ? FONTS.mono : span.bold ? FONTS.semibold : FONTS.regular,
      fontStyle: span.italic ? ('italic' as const) : undefined,
      textDecorationLine: span.strike ? ('line-through' as const) : span.href ? ('underline' as const) : undefined,
      color: span.code ? theme.textSecondary : span.href ? theme.tint : undefined,
      fontSize: span.code ? 15 : undefined
    }
    return (
      <Txt
        key={index}
        variant='chat'
        style={style}
        onPress={span.href ? () => onLink(span.href ?? '') : undefined}
        suppressHighlighting
      >
        {span.text}
      </Txt>
    )
  })
}

function Paragraph({ text, style }: { text: string; style?: object }) {
  return (
    <Txt variant='chat' selectable style={style}>
      <Inline text={text} />
    </Txt>
  )
}

function TableBlock({ table }: { table: Table }) {
  const theme = useTheme()
  const widths = columnWidths(table)
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false}>
      <View style={{ borderTopWidth: 0.5, borderTopColor: theme.separator }}>
        {[table.head, ...table.rows].map((row, line) => (
          <View key={line} style={{ flexDirection: 'row', borderBottomWidth: 0.5, borderBottomColor: theme.separator }}>
            {row.map((cell, column) => (
              <View key={column} style={{ width: widths[column], paddingVertical: 8, paddingRight: 14 }}>
                <Txt variant='meta' selectable tone={line === 0 ? 'secondary' : 'primary'}>
                  {line === 0 ? cell : <Inline text={cell} />}
                </Txt>
              </View>
            ))}
          </View>
        ))}
      </View>
    </ScrollView>
  )
}

function renderBlock(block: Block, index: number, color: { rule: string; secondary: string }): ReactNode {
  switch (block.type) {
    case 'paragraph':
      return <Paragraph key={index} text={block.text} />
    case 'heading':
      return (
        <Txt
          key={index}
          variant={block.level <= 2 ? 'rowTitle' : 'chat'}
          weight='semibold'
          selectable
          style={{ marginTop: 6, fontSize: block.level === 1 ? 21 : block.level === 2 ? 19 : 17 }}
        >
          <Inline text={block.text} />
        </Txt>
      )
    case 'code':
      return <CodeBlock key={index} code={block.code} language={block.language} />
    case 'table':
      return <TableBlock key={index} table={block.table} />
    case 'rule':
      return <View key={index} style={{ height: 1, backgroundColor: color.rule, marginVertical: 6 }} />
    case 'quote':
      return (
        <View key={index} style={{ borderLeftWidth: 3, borderLeftColor: color.rule, paddingLeft: 12 }}>
          <Paragraph text={block.text} style={{ color: color.secondary }} />
        </View>
      )
    case 'list':
      return (
        <View key={index} style={{ gap: 4 }}>
          {block.items.map((item, itemIndex) => (
            <View key={itemIndex} style={{ flexDirection: 'row', paddingLeft: item.depth * 18 }}>
              <Txt variant='chat' tone='secondary' style={{ width: block.ordered ? 26 : 18 }}>
                {block.ordered ? item.marker : '•'}
              </Txt>
              <View style={{ flex: 1 }}>
                <Paragraph text={item.text} />
              </View>
            </View>
          ))}
        </View>
      )
  }
}

export const Markdown = memo(function Markdown({ text }: { text: string }) {
  const theme = useTheme()
  const blocks = parseBlocks(text)
  return (
    <View style={{ gap: 9 }}>
      {blocks.map((block, index) => renderBlock(block, index, { rule: theme.rule, secondary: theme.textSecondary }))}
    </View>
  )
})
