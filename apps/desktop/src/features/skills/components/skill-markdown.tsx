import Markdown from 'react-markdown'
import type { Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { MarkdownLink } from '@/components/markdown-link'
import { MarkdownPre } from '@/features/threads/components/chat-items'
import { splitFrontMatter } from '../filter'

const REMARK_PLUGINS = [remarkGfm]

// Remote images are blocked by the CSP, so an image shows as its link.
const COMPONENTS: Components = {
  a: MarkdownLink,
  pre: MarkdownPre,
  img: ({ src, alt }) => <MarkdownLink href={typeof src === 'string' ? src : undefined}>{alt ?? src}</MarkdownLink>
}

// The front matter stays visible as text: fields such as allowed-tools matter when reviewing a skill.
export const SkillMarkdown = ({ text }: { text: string }) => {
  const { frontMatter, body } = splitFrontMatter(text)

  return (
    <div className='flex flex-col gap-3'>
      {frontMatter ? (
        <pre className='overflow-x-auto rounded-md border bg-muted/40 px-3 py-2 font-mono text-xs whitespace-pre-wrap select-text'>
          {frontMatter}
        </pre>
      ) : null}
      <div className='markdown text-sm leading-relaxed break-words select-text'>
        <Markdown remarkPlugins={REMARK_PLUGINS} components={COMPONENTS}>
          {body}
        </Markdown>
      </div>
    </div>
  )
}
