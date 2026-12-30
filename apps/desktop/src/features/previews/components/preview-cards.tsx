import { useRef } from 'react'
import { isThreadPage } from '../detect'
import type { PreviewRef } from '../types'
import { PreviewCard } from './preview-card'
import { ThreadPage } from './thread-page'

type PreviewCardsProps = { root: string; previews: ReadonlyArray<PreviewRef>; isInThread?: boolean }

export const PreviewCards = ({ root, previews, isInThread = false }: PreviewCardsProps) => {
  const holderRef = useRef<HTMLDivElement>(null)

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
