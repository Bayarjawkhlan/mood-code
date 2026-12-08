import { Trans } from '@lingui/react/macro'
import Markdown from 'react-markdown'
import type { Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { MarkdownLink } from '@/components/markdown-link'
import { ImageIcon } from 'lucide-react'

const REMARK_PLUGINS = [remarkGfm]

// Remote images are blocked by the CSP, so an image becomes a link that opens it in the browser.
const COMPONENTS: Components = {
  a: MarkdownLink,
  img: ({ src, alt }) => (
    <MarkdownLink href={typeof src === 'string' ? src : undefined} className='inline-flex items-center gap-1'>
      <ImageIcon className='size-3.5' />
      {alt?.trim() ? alt : <Trans>Image</Trans>}
    </MarkdownLink>
  )
}

export const IssueMarkdown = ({ text }: { text: string }) =>
  text.trim() === '' ? (
    <p className='text-sm text-muted-foreground italic'>
      <Trans>No description.</Trans>
    </p>
  ) : (
    <div className='markdown text-sm leading-relaxed break-words select-text'>
      <Markdown remarkPlugins={REMARK_PLUGINS} components={COMPONENTS}>
        {text}
      </Markdown>
    </div>
  )
