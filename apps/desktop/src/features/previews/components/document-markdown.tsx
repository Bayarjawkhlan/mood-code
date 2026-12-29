import { useMemo } from 'react'
import Markdown from 'react-markdown'
import type { Components } from 'react-markdown'
import rehypeRaw from 'rehype-raw'
import rehypeSanitize from 'rehype-sanitize'
import remarkGfm from 'remark-gfm'
import { localLink, withFrontMatterShown } from '@mood-code/viewers/documents'
import { MarkdownLink } from '@/components/markdown-link'
import { revealInFile } from '@/features/editor/buffers'
import { useEditor } from '@/features/editor/store'
import { parentFolder } from '@/features/files/paths'
import { MarkdownPre } from '@/features/threads/components/chat-items'
import { projectRootOf } from '@/features/workspace/project-root'
import { previewSrc } from '../utils'

const REMARK_PLUGINS = [remarkGfm]

// Documents hold HTML, so it is read and then cleaned; the order matters.
const REHYPE_PLUGINS = [rehypeRaw, rehypeSanitize]

const componentsFor = (path: string): Components => {
  const folder = parentFolder(path)
  const root = projectRootOf(path)
  return {
    pre: MarkdownPre,
    a: ({ href, children, ...props }) => {
      const local = href === undefined ? null : localLink(href, folder, root)
      if (local === null)
        return (
          <MarkdownLink href={href} {...props}>
            {children}
          </MarkdownLink>
        )
      return (
        <a
          href={href}
          onClick={(event) => {
            event.preventDefault()
            if (local.line === null) useEditor.getState().openFile(local.path, { isPreview: true })
            else revealInFile(local.path, { line: local.line, column: 0, length: 0 }, { isPreview: true })
          }}
        >
          {children}
        </a>
      )
    },
    // The app loads no pictures from the web, so one of those shows as its link.
    img: ({ src, alt, width, height }) => {
      const local = typeof src === 'string' ? localLink(src, folder, root) : null
      if (local) return <img src={previewSrc(local.path, 0)} alt={alt} width={width} height={height} />
      if (typeof src === 'string' && src.startsWith('data:image/')) return <img src={src} alt={alt} />
      return <MarkdownLink href={typeof src === 'string' ? src : undefined}>{alt ?? src}</MarkdownLink>
    }
  }
}

export const DocumentMarkdown = ({ path, text }: { path: string; text: string }) => {
  const components = useMemo(() => componentsFor(path), [path])
  return (
    <div className='markdown reply document'>
      <Markdown remarkPlugins={REMARK_PLUGINS} rehypePlugins={REHYPE_PLUGINS} components={components}>
        {withFrontMatterShown(text)}
      </Markdown>
    </div>
  )
}
