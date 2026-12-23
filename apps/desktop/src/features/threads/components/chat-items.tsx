import { Trans } from '@lingui/react/macro'
import { isValidElement, memo } from 'react'
import type { ComponentProps, ReactNode } from 'react'
import Markdown from 'react-markdown'
import type { Components, ExtraProps } from 'react-markdown'
import remarkBreaks from 'remark-breaks'
import remarkGfm from 'remark-gfm'
import { PromptView } from '@/features/composer/components/prompt-view'
import { CodeBlockFrame } from '@/features/response-links/components/code-block-frame'
import { ChatLink, InlineCodePath } from '@/features/response-links/components/path-link'
import { SimulatorToolCard } from '@/features/simulators/components/simulator-tool-card'
import { simulatorCall } from '@/features/simulators/tool-call'
import type { ChatItem, UserItem } from '@/features/workspace/types'
import { useHighlightedCode } from '@/hooks/use-highlighted-code'
import { cn } from '@/lib/utils'
import { ChevronRightIcon, MessageCircleQuestionMarkIcon } from 'lucide-react'
import { useRevealAt } from '../reveal'
import { ThoughtRow, ToolCallRow } from './tool-run'

const REMARK_PLUGINS = [remarkGfm, remarkBreaks]

type HighlightedCodeProps = { code: string; language: string }

const HighlightedCode = ({ code, language }: HighlightedCodeProps) => {
  const lines = useHighlightedCode(code, language)

  return (
    <pre>
      <code>
        {lines.map((line, index) => (
          <span key={index} className='block min-h-lh'>
            {line}
          </span>
        ))}
      </code>
    </pre>
  )
}

export const MarkdownPre = ({ children, node: _node, ...props }: ComponentProps<'pre'> & ExtraProps) => {
  if (isValidElement<{ className?: string; children?: ReactNode }>(children)) {
    const language = /language-(\S+)/.exec(children.props.className ?? '')?.[1]
    const code = children.props.children
    if (language && typeof code === 'string') {
      return (
        <CodeBlockFrame code={code} language={language}>
          <HighlightedCode code={code} language={language} />
        </CodeBlockFrame>
      )
    }
    if (typeof code === 'string') {
      return (
        <CodeBlockFrame code={code} language='text'>
          <pre {...props}>{children}</pre>
        </CodeBlockFrame>
      )
    }
  }
  return <pre {...props}>{children}</pre>
}

const NUMERIC_CELL = /^[\s$€£¥~≈<>±+−-]*\d[\d\s.,:/]*(?:%|[a-zµ]{1,3}|×)?$/i

const MarkdownCell = ({ children, node: _node, ...props }: ComponentProps<'td'> & ExtraProps) => (
  <td {...props} data-numeric={typeof children === 'string' && NUMERIC_CELL.test(children.trim()) ? '' : undefined}>
    {children}
  </td>
)

const MARKDOWN_COMPONENTS: Components = { a: ChatLink, code: InlineCodePath, pre: MarkdownPre, td: MarkdownCell }

type PromptLineProps = { item: UserItem; skillNames: ReadonlySet<string> }

export const PromptLine = memo(({ item, skillNames }: PromptLineProps) => {
  const revealAt = useRevealAt([item.id], 'text')

  // A request from outside shows the person's own words; the prompt the agent got stays one click away.
  const shown = item.request?.text ?? null
  const body = <PromptView text={shown ?? item.text} images={item.images} names={skillNames} revealAt={revealAt} />
  const sender = item.from?.title ?? ''
  const folded = item.wake ? (
    <Trans>Results sent to the agent</Trans>
  ) : item.handoff ? (
    <Trans>Hand-off sent to the new agent</Trans>
  ) : item.from?.kind === 'handoff' ? (
    <Trans>Handed off from “{sender}”</Trans>
  ) : null
  return (
    <div
      data-prompt-id={item.id}
      className='-mx-1.5 flex min-w-0 items-start gap-2 rounded px-1.5 text-[15px] leading-6 font-medium transition-colors duration-500 data-[flash=true]:bg-raise'
    >
      <span aria-hidden className='shrink-0 font-mono text-muted-foreground'>
        ›
      </span>
      {folded === null ? (
        <div className='min-w-0 flex-1'>
          {body}
          {shown === null ? null : (
            <details data-find-part='sent' className='group mt-1 text-[12.5px] font-normal'>
              <summary className='flex w-fit cursor-default list-none items-center gap-1 text-muted-foreground'>
                <Trans>What the agent got</Trans>
                <ChevronRightIcon className='size-3 shrink-0 transition-transform group-open:rotate-90' />
              </summary>
              <pre className='mt-1.5 max-h-80 overflow-auto rounded-[3px] bg-raise px-2.5 py-2 font-mono text-[11.5px] whitespace-pre-wrap text-fg2'>
                {item.text}
              </pre>
            </details>
          )}
        </div>
      ) : (
        <details className='group min-w-0 flex-1'>
          <summary className='flex cursor-default list-none items-center gap-1.5 text-muted-foreground'>
            {folded}
            <ChevronRightIcon className='size-3.5 shrink-0 transition-transform group-open:rotate-90' />
          </summary>
          <div className='mt-2'>{body}</div>
        </details>
      )}
    </div>
  )
})

PromptLine.displayName = 'PromptLine'

const QuestionsCard = ({ item }: { item: Extract<ChatItem, { kind: 'questions' }> }) => {
  const isWhole = useRevealAt([item.id]) !== null

  return (
    <div className='rounded border border-line px-2.5 py-2 text-xs'>
      <div className='flex items-center gap-1.5 text-muted-foreground'>
        <MessageCircleQuestionMarkIcon className='size-3.5 shrink-0' />
        <span className='font-medium text-foreground'>
          {item.answers ? <Trans>Questions</Trans> : <Trans>The questions went unanswered</Trans>}
        </span>
      </div>
      <dl className='mt-1.5 grid grid-cols-[minmax(0,auto)_minmax(0,1fr)] gap-x-3 gap-y-1 select-text'>
        {item.questions.map((question, index) => (
          <div key={index} className='contents'>
            <dt className='text-muted-foreground'>
              {isWhole ? question.question : question.header || question.question}
            </dt>
            <dd className='whitespace-pre-wrap'>
              {item.answers ? (item.answers[index] ?? '') : <span className='text-muted-foreground'>—</span>}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  )
}

type ChatItemViewProps = {
  item: Extract<ChatItem, { kind: 'assistant' | 'tool' | 'thinking' | 'notice' | 'questions' }>
}

export const ChatItemView = memo(({ item }: ChatItemViewProps) => {
  switch (item.kind) {
    case 'assistant':
      return (
        <div className='markdown reply text-[15px] select-text'>
          <Markdown remarkPlugins={REMARK_PLUGINS} components={MARKDOWN_COMPONENTS}>
            {item.text}
          </Markdown>
        </div>
      )
    case 'tool': {
      const simulator = simulatorCall(item.name, item.detail, item.output)
      if (simulator) {
        return <SimulatorToolCard call={simulator} isRunning={item.output === null} isError={item.isError} />
      }
      return <ToolCallRow item={item} />
    }
    case 'thinking':
      return <ThoughtRow item={item} />
    case 'notice':
      return (
        <div
          className={cn(
            'text-xs whitespace-pre-wrap select-text',
            item.tone === 'error' ? 'border-l-2 border-bad py-0.5 pl-3 text-bad' : 'text-muted-foreground'
          )}
        >
          {item.text}
        </div>
      )
    case 'questions':
      return <QuestionsCard item={item} />
  }
})

ChatItemView.displayName = 'ChatItemView'
