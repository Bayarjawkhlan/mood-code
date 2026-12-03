import { ChevronRightIcon, TerminalSquareIcon } from 'lucide-react'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'

import type { ChatItem } from '@/features/workspace/types'
import { cn } from '@/lib/utils'

type ChatItemViewProps = { item: ChatItem }

export const ChatItemView = ({ item }: ChatItemViewProps) => {
  switch (item.kind) {
    case 'user':
      return (
        <div className="ml-auto max-w-[85%] rounded-lg bg-secondary px-3 py-2 text-sm whitespace-pre-wrap select-text">
          {item.text}
        </div>
      )
    case 'assistant':
      return (
        <div className="markdown text-sm leading-relaxed select-text">
          <Markdown remarkPlugins={[remarkGfm]}>{item.text}</Markdown>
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
            item.tone === 'error' ? 'rounded-md border border-destructive/40 bg-destructive/10 p-2 text-destructive' : 'text-muted-foreground'
          )}
        >
          {item.text}
        </div>
      )
  }
}
