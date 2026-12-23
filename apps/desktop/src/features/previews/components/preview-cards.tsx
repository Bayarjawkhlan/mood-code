import { useRef } from 'react'
import { usePathScope } from '@/features/response-links/utils'
import { isThreadPage } from '../detect'
import type { PreviewRef } from '../types'
import { PreviewCard } from './preview-card'
import { ThreadPage } from './thread-page'

type PreviewCardsProps = { previews: ReadonlyArray<PreviewRef>; isInThread?: boolean }

export const PreviewCards = ({ previews, isInThread = false }: PreviewCardsProps) => {
  const holderRef = useRef<HTMLDivElement>(null)
  const root = usePathScope()?.root ?? null

  if (root === null) return null
  return (
    <div ref={holderRef} className='flex flex-col gap-3'>
      {previews.map((preview) =>
        isInThread && isThreadPage(preview.kind) ? (
          <ThreadPage key={preview.path} root={root} preview={preview} holderRef={holderRef} />
        ) : (
          <PreviewCard key={preview.path} root={root} preview={preview} />
        )
      )}
    </div>
  )
}
