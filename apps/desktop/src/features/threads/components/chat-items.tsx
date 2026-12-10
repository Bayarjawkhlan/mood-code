import { Trans } from '@lingui/react/macro'
import { isValidElement, memo } from 'react'
import type { ComponentProps, ReactNode } from 'react'
import Markdown from 'react-markdown'
import type { Components, ExtraProps } from 'react-markdown'
import remarkBreaks from 'remark-breaks'
import remarkGfm from 'remark-gfm'
import { PromptView } from '@/features/composer/components/prompt-view'
import { CodeBlockFrame } from '@/features/response-links/components/code-block-frame'
import { ChatLink, InlineCodePath, ToolDetailPaths } from '@/features/response-links/components/path-link'
import { SimulatorToolCard } from '@/features/simulators/components/simulator-tool-card'
import { simulatorCall } from '@/features/simulators/tool-call'
import type { ChatItem } from '@/features/workspace/types'
import { useHighlightedCode } from '@/hooks/use-highlighted-code'
import { cn } from '@/lib/utils'
import { ChevronRightIcon, MessageCircleQuestionMarkIcon, TerminalSquareIcon } from 'lucide-react'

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
  }
  return <pre {...props}>{children}</pre>
}

const MARKDOWN_COMPONENTS: Components = { a: ChatLink, code: InlineCodePath, pre: MarkdownPre }

const NO_SKILLS: ReadonlySet<string> = new Set()

type ChatItemViewProps = {
  item: Exclude<ChatItem, { kind: 'subThread' | 'memory' | 'handoff' | 'threadResult' }>
  skillNames?: ReadonlySet<string>
}

export const ChatItemView = memo(({ item, skillNames = NO_SKILLS }: ChatItemViewProps) => {
  switch (item.kind) {
    case 'user':
      if (item.wake) {
        return (
          <details
            data-prompt-id={item.id}
            className='group ml-auto w-full max-w-[85%] min-w-0 rounded-lg bg-secondary text-sm transition-shadow duration-500 data-[flash=true]:ring-2 data-[flash=true]:ring-ring'
          >
            <summary className='flex cursor-default list-none items-center gap-1.5 px-3 py-2 text-muted-foreground'>
              <ChevronRightIcon className='size-3 shrink-0 transition-transform group-open:rotate-90' />
              <Trans>Sub-thread results sent to the agent</Trans>
            </summary>
            <div className='border-t px-3 py-2'>
              <PromptView text={item.text} images={item.images} names={skillNames} />
            </div>
          </details>
        )
      }
      if (item.handoff) {
        return (
          <details
            data-prompt-id={item.id}
            className='group ml-auto w-full max-w-[85%] min-w-0 rounded-lg bg-secondary text-sm transition-shadow duration-500 data-[flash=true]:ring-2 data-[flash=true]:ring-ring'
          >
            <summary className='flex cursor-default list-none items-center gap-1.5 px-3 py-2 text-muted-foreground'>
              <ChevronRightIcon className='size-3 shrink-0 transition-transform group-open:rotate-90' />
              <Trans>Hand-off sent to the new agent</Trans>
            </summary>
            <div className='border-t px-3 py-2'>
              <PromptView text={item.text} images={item.images} names={skillNames} />
            </div>
          </details>
        )
      }
      return (
        <div
          data-prompt-id={item.id}
          className='ml-auto w-fit max-w-[85%] min-w-0 rounded-lg bg-secondary px-3 py-2 transition-shadow duration-500 data-[flash=true]:ring-2 data-[flash=true]:ring-ring'
        >
          <PromptView text={item.text} images={item.images} names={skillNames} />
        </div>
      )
    case 'assistant':
      return (
        <div className='markdown text-sm leading-relaxed select-text'>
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
      return (
        <details className='group rounded-md border bg-muted/40 text-xs'>
          <summary className='flex cursor-default list-none items-center gap-1.5 px-2 py-1.5 text-muted-foreground'>
            <ChevronRightIcon className='size-3 shrink-0 transition-transform group-open:rotate-90' />
            <TerminalSquareIcon className='size-3.5 shrink-0' />
            <span className='font-medium text-foreground'>{item.name}</span>
            <ToolDetailPaths detail={item.detail} />
            {item.output === null ? (
              <span className='ml-auto shrink-0'>
                <Trans>running…</Trans>
              </span>
            ) : null}
            {item.isError ? (
              <span className='ml-auto shrink-0 text-destructive'>
                <Trans>failed</Trans>
              </span>
            ) : null}
          </summary>
          {item.output ? (
            <pre className='max-h-64 overflow-auto border-t px-2 py-1.5 font-mono text-[11px] whitespace-pre-wrap select-text'>
              {item.output}
            </pre>
          ) : null}
        </details>
      )
    }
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
    case 'questions':
      return (
        <div className='rounded-md border bg-muted/40 px-2.5 py-2 text-xs'>
          <div className='flex items-center gap-1.5 text-muted-foreground'>
            <MessageCircleQuestionMarkIcon className='size-3.5 shrink-0' />
            <span className='font-medium text-foreground'>
              {item.answers ? <Trans>Questions</Trans> : <Trans>The questions went unanswered</Trans>}
            </span>
          </div>
          <dl className='mt-1.5 grid grid-cols-[minmax(0,auto)_minmax(0,1fr)] gap-x-3 gap-y-1 select-text'>
            {item.questions.map((question, index) => (
              <div key={index} className='contents'>
                <dt className='text-muted-foreground'>{question.header || question.question}</dt>
                <dd className='whitespace-pre-wrap'>
                  {item.answers ? (item.answers[index] ?? '') : <span className='text-muted-foreground'>—</span>}
                </dd>
              </div>
            ))}
          </dl>
        </div>
      )
  }
})

ChatItemView.displayName = 'ChatItemView'
