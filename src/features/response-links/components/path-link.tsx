import { openUrl } from '@tauri-apps/plugin-opener'
import { type ComponentProps, Fragment, type KeyboardEvent, type MouseEvent, type ReactNode, useMemo } from 'react'
import type { ExtraProps } from 'react-markdown'

import type { ResolvedPath } from '@/lib/ipc'

import type { PathRef, PathScope } from '../types'
import { openResolvedPath, parsePathRef, usePathScope, usePathTarget } from '../utils'

type PathAnchorProps = { target: ResolvedPath; pathRef: PathRef; scope: PathScope | null; children: ReactNode }

const PathAnchor = ({ target, pathRef, scope, children }: PathAnchorProps) => {
  // Stopping here keeps a click on a tool card's summary from folding the card.
  const handleOpen = (event: MouseEvent | KeyboardEvent) => {
    event.preventDefault()
    event.stopPropagation()
    openResolvedPath(target, pathRef, scope)
  }

  const handleKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Enter') handleOpen(event)
  }

  const location = pathRef.line === null ? '' : `:${pathRef.line}${pathRef.column === null ? '' : `:${pathRef.column}`}`
  return (
    <span
      role="link"
      tabIndex={0}
      title={`${target.path}${location}`}
      onClick={handleOpen}
      onKeyDown={handleKeyDown}
      className="path-link"
    >
      {children}
    </span>
  )
}

const usePathLink = (text: string | null, isHref = false) => {
  const scope = usePathScope()
  const pathRef = useMemo(() => (scope && text !== null ? parsePathRef(text, isHref) : null), [scope, text, isHref])
  const target = usePathTarget(pathRef?.raw ?? null, scope?.root ?? null)
  return pathRef && target ? { scope, pathRef, target } : null
}

type PathLinkProps = { href: string | undefined; children: ReactNode }

export const PathLink = ({ href, children }: PathLinkProps) => {
  const link = usePathLink(href ?? null, true)

  if (!link) return <>{children}</>
  return (
    <PathAnchor target={link.target} pathRef={link.pathRef} scope={link.scope}>
      {children}
    </PathAnchor>
  )
}

// Stands in for `MarkdownLink` from the in-flight `components/markdown-link.tsx` until both land together.
export const ChatLink = ({ href, children, node: _node, ...props }: ComponentProps<'a'> & ExtraProps) =>
  href !== undefined && parsePathRef(href, true) ? (
    <PathLink href={href}>{children}</PathLink>
  ) : (
    <a
      href={href}
      {...props}
      onClick={(event) => {
        // A followed link would navigate the app's own web view away from the app.
        event.preventDefault()
        if (href?.startsWith('https://') || href?.startsWith('http://')) void openUrl(href)
      }}
    >
      {children}
    </a>
  )

// react-markdown passes block code here too; only inline code has no language class and no newline.
export const InlineCodePath = ({ className, children, node: _node, ...props }: ComponentProps<'code'> & ExtraProps) => {
  const text = !className && typeof children === 'string' && !children.includes('\n') ? children : null
  const link = usePathLink(text)

  const code = (
    <code className={className} {...props}>
      {children}
    </code>
  )
  if (!link) return code
  return (
    <PathAnchor target={link.target} pathRef={link.pathRef} scope={link.scope}>
      {code}
    </PathAnchor>
  )
}

const DetailPath = ({ text }: { text: string }) => {
  const link = usePathLink(text)

  if (!link) return text
  return (
    <PathAnchor target={link.target} pathRef={link.pathRef} scope={link.scope}>
      {text}
    </PathAnchor>
  )
}

// Codex lists every file of an edit in one detail, joined with ", ".
export const ToolDetailPaths = ({ detail }: { detail: string }) => (
  <span className="truncate font-mono">
    {detail.split(', ').map((part, index) => (
      <Fragment key={index}>
        {index > 0 ? ', ' : null}
        <DetailPath text={part} />
      </Fragment>
    ))}
  </span>
)
