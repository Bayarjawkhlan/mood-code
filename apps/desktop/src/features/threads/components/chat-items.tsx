import { Trans, useLingui } from '@lingui/react/macro'
import { isValidElement, memo, useEffect, useRef, useState } from 'react'
import type { ComponentProps, ReactNode } from 'react'
import Markdown from 'react-markdown'
import type { Components, ExtraProps } from 'react-markdown'
import remarkBreaks from 'remark-breaks'
import remarkGfm from 'remark-gfm'
import { Button } from '@/components/ui/button'
import { SkillChip } from '@/features/composer/components/skill-chip'
import { skillSegments } from '@/features/composer/utils'
import { CodeBlockFrame } from '@/features/response-links/components/code-block-frame'
import { ChatLink, InlineCodePath, ToolDetailPaths } from '@/features/response-links/components/path-link'
import type { ChatItem } from '@/features/workspace/types'
import { useHighlightedCode } from '@/hooks/use-highlighted-code'
import type { ApprovalDecision, ApprovalKind } from '@/lib/ipc'
import { cn } from '@/lib/utils'
import { ChevronRightIcon, FilePenIcon, ShieldQuestionIcon, TerminalSquareIcon, WrenchIcon } from 'lucide-react'
import type { PendingApproval } from '../types'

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

const MarkdownPre = ({ children, node: _node, ...props }: ComponentProps<'pre'> & ExtraProps) => {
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
  item: Exclude<ChatItem, { kind: 'subThread' | 'memory' }>
  skillNames?: ReadonlySet<string>
}

export const ChatItemView = memo(({ item, skillNames = NO_SKILLS }: ChatItemViewProps) => {
  switch (item.kind) {
    case 'user':
      return (
        <div
          data-prompt-id={item.id}
          className='ml-auto flex max-w-[85%] flex-col gap-2 rounded-lg bg-secondary px-3 py-2 text-sm transition-shadow duration-500 data-[flash=true]:ring-2 data-[flash=true]:ring-ring'
        >
          {item.images.length > 0 ? (
            <div className='flex flex-wrap gap-1.5'>
              {item.images.map((image, index) => (
                <img
                  key={index}
                  src={`data:${image.mediaType};base64,${image.dataBase64}`}
                  alt={image.name}
                  className='size-16 rounded-md border object-cover'
                />
              ))}
            </div>
          ) : null}
          {item.text ? (
            <div className='whitespace-pre-wrap select-text'>
              {skillSegments(item.text, skillNames).map((segment, index) =>
                segment.kind === 'skill' ? <SkillChip key={index} name={segment.name} /> : segment.text
              )}
            </div>
          ) : null}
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
    case 'tool':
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

ChatItemView.displayName = 'ChatItemView'

const APPROVAL_ICONS: Record<ApprovalKind, typeof WrenchIcon> = {
  command: TerminalSquareIcon,
  fileChange: FilePenIcon,
  tool: WrenchIcon
}

const diffLineClass = (line: string) => {
  if (line.startsWith('+')) return 'text-diff-added'
  if (line.startsWith('-')) return 'text-diff-deleted'
  return undefined
}

type ApprovalCardProps = {
  approval: PendingApproval
  canAllowForThread: boolean
  onAnswer: (decision: ApprovalDecision) => Promise<void>
}

const isTyping = (element: Element | null) =>
  element instanceof HTMLElement && (element.isContentEditable || element.matches('input, textarea, select'))

export const ApprovalCard = ({ approval, canAllowForThread, onAnswer }: ApprovalCardProps) => {
  const { t } = useLingui()

  const allowRef = useRef<HTMLButtonElement>(null)
  const [answering, setAnswering] = useState<ApprovalDecision | null>(null)

  // Focus moves to the card only when it would not pull the caret out of a field the user is typing in.
  useEffect(() => {
    if (!isTyping(document.activeElement)) allowRef.current?.focus({ preventScroll: true })
  }, [])

  // The buttons stay disabled after a successful answer: the card leaves once the CLI reports it resolved, and a
  // failed answer removes it at once.
  const handleAnswer = (decision: ApprovalDecision) => {
    setAnswering(decision)
    void onAnswer(decision)
  }

  const Icon = APPROVAL_ICONS[approval.kind]
  const lines = approval.detail.split('\n')
  const tool = approval.tool
  return (
    <div role='group' aria-label={t`${tool} needs approval`} className='rounded-lg border bg-card text-sm'>
      <div className='flex items-center gap-2 px-3 pt-2.5 pb-2'>
        <ShieldQuestionIcon className='size-4 shrink-0 text-muted-foreground' />
        <span className='font-medium'>
          <Trans>Allow {tool}?</Trans>
        </span>
        <Icon className='ml-auto size-3.5 shrink-0 text-muted-foreground' />
      </div>
      {approval.detail ? (
        <pre className='mx-3 max-h-64 overflow-auto rounded-md border bg-muted/40 px-2 py-1.5 font-mono text-[11px] whitespace-pre-wrap select-text'>
          {approval.kind === 'command'
            ? approval.detail
            : lines.map((line, index) => (
                <span key={index} className={cn('block min-h-lh', index === 0 ? 'font-medium' : diffLineClass(line))}>
                  {line}
                </span>
              ))}
        </pre>
      ) : null}
      <div className='flex flex-wrap items-center gap-1.5 px-3 pt-2.5 pb-3'>
        <Button ref={allowRef} size='sm' disabled={answering !== null} onClick={() => handleAnswer('once')}>
          <Trans>Allow once</Trans>
        </Button>
        {canAllowForThread ? (
          <Button size='sm' variant='secondary' disabled={answering !== null} onClick={() => handleAnswer('session')}>
            <Trans>Allow for this thread</Trans>
          </Button>
        ) : null}
        <Button
          size='sm'
          variant='ghost'
          disabled={answering !== null}
          onClick={() => handleAnswer('deny')}
          className='text-muted-foreground hover:text-destructive'
        >
          <Trans>Deny</Trans>
        </Button>
      </div>
    </div>
  )
}
