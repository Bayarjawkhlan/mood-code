import { ChevronRightIcon, TerminalSquareIcon } from 'lucide-react'
import { type ComponentProps, isValidElement, memo, type ReactNode } from 'react'
import Markdown, { type Components, type ExtraProps } from 'react-markdown'
import remarkBreaks from 'remark-breaks'
import remarkGfm from 'remark-gfm'

import type { ChatItem } from '@/features/workspace/types'
import { useHighlightedCode } from '@/hooks/use-highlighted-code'
import { cn } from '@/lib/utils'

const REMARK_PLUGINS = [remarkGfm, remarkBreaks]

type HighlightedCodeProps = { code: string; language: string }

const HighlightedCode = ({ code, language }: HighlightedCodeProps) => {
  const lines = useHighlightedCode(code, language)

  return (
    <pre>
      <code>
        {lines.map((line, index) => (
          <span key={index} className="block min-h-lh">
            {line}
          </span>
        ))}
      </code>
    </pre>
  )
}

const MarkdownPre = ({ children, node: _node, ...props }: ComponentProps<'pre'> & ExtraProps) => {
  if (isValidElement<{ className?: string; children?: ReactNode }>(children)) {
    const language = /language-(\S+)/.exec(children.props.className ?? '')?.[1]
    const code = children.props.children
    if (language && typeof code === 'string') return <HighlightedCode code={code} language={language} />
  }
  return <pre {...props}>{children}</pre>
}

const MARKDOWN_COMPONENTS: Components = { pre: MarkdownPre }

type ChatItemViewProps = { item: Exclude<ChatItem, { kind: 'subSession' }> }

export const ChatItemView = memo(({ item }: ChatItemViewProps) => {
  switch (item.kind) {
    case 'user':
      return (
        <div className="ml-auto flex max-w-[85%] flex-col gap-2 rounded-lg bg-secondary px-3 py-2 text-sm">
          {item.images.length > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              {item.images.map((image, index) => (
                <img
                  key={index}
                  src={`data:${image.mediaType};base64,${image.dataBase64}`}
                  alt={image.name}
                  className="size-16 rounded-md border object-cover"
                />
              ))}
            </div>
          ) : null}
          {item.text ? <div className="whitespace-pre-wrap select-text">{item.text}</div> : null}
        </div>
      )
    case 'assistant':
      return (
        <div className="markdown text-sm leading-relaxed select-text">
          <Markdown remarkPlugins={REMARK_PLUGINS} components={MARKDOWN_COMPONENTS}>
            {item.text}
          </Markdown>
        </div>
      )
    case 'tool':
      return (
        <details className="group rounded-md border bg-muted/40 text-xs">
          <summary className="flex cursor-default list-none items-center gap-1.5 px-2 py-1.5 text-muted-foreground">
            <ChevronRightIcon className="size-3 shrink-0 transition-transform group-open:rotate-90" />
            <TerminalSquareIcon className="size-3.5 shrink-0" />
            <span className="font-medium text-foreground">{item.name}</span>
            <span className="truncate font-mono">{item.detail}</span>
            {item.output === null ? <span className="ml-auto shrink-0">running…</span> : null}
            {item.isError ? <span className="ml-auto shrink-0 text-destructive">failed</span> : null}
          </summary>
          {item.output ? (
            <pre className="max-h-64 overflow-auto border-t px-2 py-1.5 font-mono text-[11px] whitespace-pre-wrap select-text">
              {item.output}
            </pre>
          ) : null}
        </details>
      )
    case 'notice':
      return (
        <div
          className={cn(
            'text-xs whitespace-pre-wrap select-text',
            item.tone === 'error'
              ? 'rounded-md border border-destructive/40 bg-destructive/10 p-2 text-destructive'
              : 'text-muted-foreground'
          )}
        >
          {item.text}
        </div>
      )
  }
})
