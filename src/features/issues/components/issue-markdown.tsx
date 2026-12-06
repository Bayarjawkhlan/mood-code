import { openUrl } from '@tauri-apps/plugin-opener'
import { ImageIcon } from 'lucide-react'
import Markdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'

const REMARK_PLUGINS = [remarkGfm]

const isWebUrl = (url: string | undefined): url is string =>
  url?.startsWith('https://') === true || url?.startsWith('http://') === true

// A plain link would navigate the app's own web view away from the app. Remote images are blocked by the CSP, so
// an image becomes a link that opens it in the browser.
const COMPONENTS: Components = {
  a: ({ href, children }) => (
    <a
      href={href}
      onClick={(event) => {
        event.preventDefault()
        if (isWebUrl(href)) void openUrl(href)
      }}
      className="text-primary underline-offset-2 hover:underline"
    >
      {children}
    </a>
  ),
  img: ({ src, alt }) => {
    const url = typeof src === 'string' ? src : undefined
    return (
      <a
        href={url}
        onClick={(event) => {
          event.preventDefault()
          if (isWebUrl(url)) void openUrl(url)
        }}
        className="inline-flex items-center gap-1 text-primary underline-offset-2 hover:underline"
      >
        <ImageIcon className="size-3.5" />
        {alt?.trim() ? alt : 'Image'}
      </a>
    )
  }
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
