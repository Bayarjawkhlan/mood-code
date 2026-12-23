import { Trans } from '@lingui/react/macro'
import type { ReactNode } from 'react'
import { exitCodeOf, prettyJson } from '@mood-code/protocol/tools'
import type { ToolCallInfo } from '@mood-code/protocol/tools'
import { DiffFold } from '@/features/editor/components/diff-fold'
import { InlineDiff } from '@/features/editor/components/inline-diff'
import { OutputPaths } from '@/features/response-links/components/path-link'
import { usePathScope } from '@/features/response-links/utils'
import type { ToolItem } from '@/features/workspace/types'
import { cn } from '@/lib/utils'

const MAX_PATH_LINES = 300

const Output = ({ children, isError }: { children: ReactNode; isError: boolean }) => (
  <pre
    className={cn(
      'max-h-64 overflow-auto rounded border border-line bg-panel px-2 py-1.5 font-mono text-[11px] whitespace-pre-wrap select-text',
      isError && 'text-destructive'
    )}
  >
    {children}
  </pre>
)

const CommandStatus = ({ item }: { item: ToolItem }) => {
  if (item.output === null) return null
  const code = item.isError ? exitCodeOf(item.output) : null
  return (
    <span className={cn('text-[11px]', item.isError ? 'text-destructive' : 'text-muted-foreground')}>
      {code !== null ? (
        <Trans>Exit code {code}</Trans>
      ) : item.isError ? (
        <Trans>Failed</Trans>
      ) : (
        <Trans>Succeeded</Trans>
      )}
    </span>
  )
}

const lineCount = (text: string | null) => text?.split('\n').length ?? 0

const editedLines = ({ oldText, newText }: { oldText: string | null; newText: string | null }) =>
  Math.max(lineCount(oldText), lineCount(newText))

type ToolCallContentProps = { item: ToolItem; call: ToolCallInfo; isWhole: boolean }

export const ToolCallContent = ({ item, call, isWhole }: ToolCallContentProps) => {
  const scope = usePathScope()

  const output = item.output ?? ''
  const empty = item.output === null ? <Trans>Still running…</Trans> : <Trans>(no output)</Trans>
  const body = (() => {
    switch (call.kind) {
      case 'edit': {
        const edits = (item.edits ?? []).filter((edit) => edit.oldText !== null && edit.newText !== null)
        if (edits.length === 0) {
          return item.edits?.length ? (
            <p className='text-[11px] text-muted-foreground'>
              <Trans>This change is too large to show here.</Trans>
            </p>
          ) : (
            <Output isError={item.isError}>{output || empty}</Output>
          )
        }
        return (
          <>
            {edits.map((edit, index) => (
              <div key={index} className='overflow-hidden rounded border border-line'>
                <DiffFold root={scope?.root ?? null} path={edit.path} lines={editedLines(edit)} isRevealed={isWhole}>
                  <InlineDiff path={edit.path} original={edit.oldText ?? ''} modified={edit.newText ?? ''} />
                </DiffFold>
              </div>
            ))}
            {item.isError ? <Output isError>{output}</Output> : null}
          </>
        )
      }
      case 'command':
        return (
          <>
            <Output isError={item.isError}>{output || empty}</Output>
            <CommandStatus item={item} />
          </>
        )
      case 'read':
      case 'search':
        return (
          <Output isError={item.isError}>
            {output ? <OutputPaths output={output} maxLines={isWhole ? Infinity : MAX_PATH_LINES} /> : empty}
          </Output>
        )
      case 'web':
      case 'task':
      case 'mcp':
      case 'other':
        return <Output isError={item.isError}>{output ? prettyJson(output) : empty}</Output>
    }
  })()
  return (
    <div data-find-part='output' className='mt-1 mb-1.5 ml-16 flex flex-col gap-1.5'>
      {body}
    </div>
  )
}
