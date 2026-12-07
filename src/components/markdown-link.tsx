import { openUrl } from '@tauri-apps/plugin-opener'
import type { ComponentProps } from 'react'
import type { ExtraProps } from 'react-markdown'

import { cn } from '@/lib/utils'

const isWebUrl = (url: string | undefined): url is string =>
  url?.startsWith('https://') === true || url?.startsWith('http://') === true

// A plain link would navigate the app's own web view away from the app, so a web link opens in the default browser
// and any other link does nothing.
export const MarkdownLink = ({ href, className, node: _node, ...props }: ComponentProps<'a'> & ExtraProps) => (
  <a
    {...props}
    href={href}
    onClick={(event) => {
      event.preventDefault()
      if (isWebUrl(href)) void openUrl(href)
    }}
    className={cn('text-primary underline-offset-2 hover:underline', className)}
  />
)
