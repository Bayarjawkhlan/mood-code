import { usePathScope } from '@/features/response-links/utils'
import type { PreviewRef } from '../types'
import { PreviewCard } from './preview-card'

export const PreviewCards = ({ previews }: { previews: ReadonlyArray<PreviewRef> }) => {
  const root = usePathScope()?.root ?? null

  if (root === null) return null
  return (
    <div className='flex flex-col gap-3'>
      {previews.map((preview) => (
        <PreviewCard key={preview.path} root={root} preview={preview} />
      ))}
    </div>
  )
}
