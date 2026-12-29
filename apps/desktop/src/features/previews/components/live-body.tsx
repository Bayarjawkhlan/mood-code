import { Suspense } from 'react'
import type { PreviewKind } from '@mood-code/viewers/kinds'
import { useViewerLabels } from '../labels'
import { modelFormatOf } from '../utils'
import { ModelViewer } from './lazy-model'

type LiveBodyProps = { kind: PreviewKind; path: string; src: string; name: string }

export const LiveBody = ({ kind, path, src, name }: LiveBodyProps) => {
  const labels = useViewerLabels()
  const format = modelFormatOf(path)
  if (kind === 'model' && format !== null)
    return (
      <Suspense fallback={null}>
        <ModelViewer url={src} format={format} name={name} labels={labels} />
      </Suspense>
    )
  if (kind === 'video') return <video src={src} controls autoPlay playsInline className='size-full object-contain' />
  return (
    <div className='flex size-full items-center justify-center p-6'>
      <audio src={src} controls autoPlay className='w-full max-w-md' />
    </div>
  )
}
