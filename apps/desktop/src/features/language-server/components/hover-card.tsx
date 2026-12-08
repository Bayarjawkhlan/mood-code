import { useLingui } from '@lingui/react/macro'
import { useEffect, useState } from 'react'
import type { KeyboardEvent } from 'react'
import Markdown from 'react-markdown'
import type { Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { toast } from 'sonner'
import { MarkdownLink } from '@/components/markdown-link'
import { useHighlightedCode } from '@/hooks/use-highlighted-code'
import { cn } from '@/lib/utils'
import { CheckIcon, CircleXIcon, CopyIcon, InfoIcon, LightbulbIcon, TriangleAlertIcon } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { copyText } from '../protocol'
import type { EditorDiagnostic, HoverContent, Severity } from '../types'

const REMARK_PLUGINS = [remarkGfm]

const MARKDOWN_COMPONENTS: Components = { a: MarkdownLink }

const SEVERITY_STYLES: Record<Severity, { icon: LucideIcon; className: string }> = {
  error: { icon: CircleXIcon, className: 'text-(--code-error)' },
  warning: { icon: TriangleAlertIcon, className: 'text-(--code-warning)' },
  info: { icon: InfoIcon, className: 'text-(--code-info)' },
  hint: { icon: LightbulbIcon, className: 'text-muted-foreground' }
}

const COPIED_MS = 1500

const Signature = ({ code, language }: { code: string; language: string }) => {
  const lines = useHighlightedCode(code, language)

  return (
    <pre className='px-3 py-2 font-mono text-xs leading-5 break-words whitespace-pre-wrap select-text'>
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

const CopyButton = ({ text }: { text: string }) => {
  const { t } = useLingui()

  const [copied, setCopied] = useState(false)

  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), COPIED_MS)
    return () => clearTimeout(timer)
  }, [copied])

  const handleCopy = () => {
    navigator.clipboard.writeText(text).then(
      () => setCopied(true),
      (error: unknown) => {
        const reason = String(error)
        toast.error(t`Could not copy: ${reason}`)
      }
    )
  }

  return (
    <button
      type='button'
      aria-label={t`Copy error`}
      title={t`Copy`}
      className='icon-action shrink-0'
      onClick={handleCopy}
    >
      {copied ? <CheckIcon /> : <CopyIcon />}
    </button>
  )
}

const DiagnosticRow = ({ diagnostic }: { diagnostic: EditorDiagnostic }) => {
  const { icon: Icon, className } = SEVERITY_STYLES[diagnostic.severity]

  return (
    <div className='flex items-start gap-2 px-3 py-2'>
      <Icon className={cn('mt-0.5 size-3.5 shrink-0', className)} />
      <p className='min-w-0 flex-1 leading-5 break-words whitespace-pre-wrap select-text'>
        {diagnostic.message}
        {diagnostic.code ? <span className='ml-1 text-muted-foreground'>({diagnostic.code})</span> : null}
      </p>
      <CopyButton text={copyText(diagnostic)} />
    </div>
  )
}

type HoverCardProps = {
  content: HoverContent | null
  diagnostics: ReadonlyArray<EditorDiagnostic>
  onClose: () => void
}

export const HoverCard = ({ content, diagnostics, onClose }: HoverCardProps) => {
  const handleKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Escape') return
    event.preventDefault()
    onClose()
  }

  return (
    <div
      onKeyDown={handleKeyDown}
      className='flex max-h-80 w-max max-w-[min(36rem,80vw)] flex-col divide-y overflow-y-auto text-[13px]'
    >
      {content?.signature ? <Signature code={content.signature.code} language={content.signature.language} /> : null}
      {content?.docs ? (
        <div className='markdown px-3 py-2 leading-relaxed break-words select-text'>
          <Markdown remarkPlugins={REMARK_PLUGINS} components={MARKDOWN_COMPONENTS}>
            {content.docs}
          </Markdown>
        </div>
      ) : null}
      {diagnostics.length > 0 ? (
        <div>
          {diagnostics.map((diagnostic, index) => (
            <DiagnosticRow key={index} diagnostic={diagnostic} />
          ))}
        </div>
      ) : null}
    </div>
  )
}
