import Markdown from 'react-markdown'
import type { Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { MarkdownLink } from '@/components/markdown-link'

const REMARK_PLUGINS = [remarkGfm]

// Remote images are blocked by the CSP, so an image shows as its link.
const COMPONENTS: Components = {
  a: MarkdownLink,
  img: ({ src, alt }) => <MarkdownLink href={typeof src === 'string' ? src : undefined}>{alt ?? src}</MarkdownLink>
}

export const InstructionsView = ({ text }: { text: string }) => (
  <div className='markdown text-[13px] leading-relaxed break-words select-text'>
    <Markdown remarkPlugins={REMARK_PLUGINS} components={COMPONENTS}>
      {text}
    </Markdown>
  </div>
)
