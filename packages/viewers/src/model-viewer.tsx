import { useEffect, useRef, useState } from 'react'
import { DEFAULT_LABELS } from './labels'
import type { ViewerLabels } from './labels'
import { createModelScene } from './model-scene'
import type { ModelScene, ModelStats } from './model-scene'
import type { ModelFormat } from './types'

const COMPRESSED = /DRACO|meshopt|KTX2/i

const failureOf = (error: unknown, labels: ViewerLabels) => {
  const reason = error instanceof Error ? error.message : String(error)
  if (COMPRESSED.test(reason)) return labels.compressedModel
  if (/WebGL/i.test(reason)) return labels.noWebgl
  return labels.modelFailed(reason)
}

const measure = new Intl.NumberFormat(undefined, { maximumSignificantDigits: 3 })

type ModelViewerProps = { url: string; format: ModelFormat; name: string; labels?: ViewerLabels }

export const ModelViewer = ({ url, format, name, labels = DEFAULT_LABELS }: ModelViewerProps) => {
  const hostRef = useRef<HTMLDivElement>(null)
  const sceneRef = useRef<ModelScene | null>(null)
  const labelsRef = useRef(labels)
  const [stats, setStats] = useState<ModelStats | null>(null)
  const [failure, setFailure] = useState<string | null>(null)
  const [isPlaying, setPlaying] = useState(false)
  const [isWireframe, setWireframe] = useState(false)
  const [hasGrid, setGrid] = useState(true)

  useEffect(() => {
    labelsRef.current = labels
  })

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    let scene: ModelScene
    try {
      scene = createModelScene(host, () => setPlaying(false))
    } catch (error) {
      setFailure(failureOf(error, labelsRef.current))
      return
    }
    sceneRef.current = scene
    scene.setGrid(true, getComputedStyle(host).getPropertyValue('--muted-foreground').trim() || '#808080')
    const sizes = new ResizeObserver(() => scene.resize(host.clientWidth, host.clientHeight))
    sizes.observe(host)
    return () => {
      sizes.disconnect()
      sceneRef.current = null
      scene.dispose()
    }
  }, [])

  useEffect(() => {
    let isCurrent = true
    sceneRef.current?.load(url, format).then(
      (loaded) => {
        if (!isCurrent || !loaded) return
        setFailure(null)
        setStats(loaded)
      },
      (error: unknown) => {
        if (isCurrent) setFailure(failureOf(error, labelsRef.current))
      }
    )
    return () => {
      isCurrent = false
    }
  }, [url, format])

  const handlePlay = () => {
    sceneRef.current?.setPlaying(!isPlaying)
    setPlaying(!isPlaying)
  }

  const handleWireframe = () => {
    sceneRef.current?.setWireframe(!isWireframe)
    setWireframe(!isWireframe)
  }

  const handleGrid = () => {
    const color = hostRef.current ? getComputedStyle(hostRef.current).getPropertyValue('--muted-foreground').trim() : ''
    sceneRef.current?.setGrid(!hasGrid, color || '#808080')
    setGrid(!hasGrid)
  }

  const isReady = stats !== null && failure === null
  return (
    <div className='mv-frame'>
      <div ref={hostRef} role='img' aria-label={name} className={failure === null ? 'mv-stage' : 'mv-stage mv-failed'}>
        {isReady ? null : (
          <p className='mv-message' role='status'>
            {failure ?? labels.loading}
          </p>
        )}
      </div>
      {isReady ? (
        <div className='mv-bar'>
          <span>{labels.triangles(stats.triangles)}</span>
          <span className='mv-grow'>{labels.size(stats.size.map((side) => measure.format(side)).join(' × '))}</span>
          {stats.animations > 0 ? (
            <button type='button' className='mv-button' aria-pressed={isPlaying} onClick={handlePlay}>
              {isPlaying ? labels.pause : labels.play}
            </button>
          ) : null}
          <button type='button' className='mv-button' aria-pressed={isWireframe} onClick={handleWireframe}>
            {labels.wireframe}
          </button>
          <button type='button' className='mv-button' aria-pressed={hasGrid} onClick={handleGrid}>
            {labels.grid}
          </button>
          <button type='button' className='mv-button' onClick={() => sceneRef.current?.reset()}>
            {labels.resetView}
          </button>
        </div>
      ) : null}
    </div>
  )
}
