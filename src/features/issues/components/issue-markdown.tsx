import { openUrl } from '@tauri-apps/plugin-opener'
import Markdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'

const REMARK_PLUGINS = [remarkGfm]

// A plain link would navigate the app's own web view away from the app.
const COMPONENTS: Components = {
  a: ({ href, children }) => (
    <a
      href={href}
      onClick={(event) => {
        event.preventDefault()
        if (href?.startsWith('https://') || href?.startsWith('http://')) void openUrl(href)
      }}
      className="text-primary underline-offset-2 hover:underline"
    >
      {children}
    </a>
  )
}

export const IssueMarkdown = ({ text }: { text: string }) =>
  text.trim() === '' ? (
    <p className="text-sm text-muted-foreground italic">No description.</p>
  ) : (
    <div className="markdown text-sm leading-relaxed break-words select-text">
      <Markdown remarkPlugins={REMARK_PLUGINS} components={COMPONENTS}>
        {text}
      </Markdown>
    </div>
  )
