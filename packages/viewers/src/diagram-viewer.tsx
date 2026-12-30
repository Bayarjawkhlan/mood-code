import { useEffect, useId, useState } from 'react'
import { DEFAULT_LABELS } from './labels'
import type { ViewerLabels } from './labels'
import { ZoomPane } from './zoom-pane'

let drawings: Promise<unknown> = Promise.resolve()

const draw = async (id: string, text: string, isDark: boolean) => {
  const { default: mermaid } = await import('mermaid')
  // `strict` cleans the drawing and turns off links and scripts the text may hold.
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: 'strict',
    suppressErrorRendering: true,
    theme: isDark ? 'dark' : 'default',
    fontFamily: 'inherit'
  })
  const { svg } = await mermaid.render(id, text)
  return svg
}

// Mermaid keeps one configuration for the page, so two drawings never run at once.
const diagramSvg = (id: string, text: string, isDark: boolean): Promise<string> => {
  const drawing = drawings.then(() => draw(id, text, isDark))
  drawings = drawing.catch(() => undefined)
  return drawing
}

const REDRAW_DELAY_MS = 150

type DiagramProps = { text: string; isDark: boolean; labels?: ViewerLabels }

export const Diagram = ({ text, isDark, labels = DEFAULT_LABELS }: DiagramProps) => {
  const id = `mv-diagram-${useId().replace(/[^\w-]/g, '')}`
  const [svg, setSvg] = useState<string | null>(null)
  const [failure, setFailure] = useState<string | null>(null)

  useEffect(() => {
    let isCurrent = true
    const timer = setTimeout(() => {
      diagramSvg(id, text, isDark).then(
        (drawn) => {
          if (!isCurrent) return
          setSvg(drawn)
          setFailure(null)
        },
        (error: unknown) => {
          if (isCurrent) setFailure(error instanceof Error ? error.message : String(error))
        }
      )
    }, REDRAW_DELAY_MS)
    return () => {
      isCurrent = false
      clearTimeout(timer)
    }
  }, [id, text, isDark])

  if (failure !== null)
    return (
      <p className='mv-message mv-pre' role='status'>
        {labels.diagramFailed(failure)}
      </p>
    )
  if (svg === null)
    return (
      <p className='mv-message' role='status'>
        {labels.loading}
      </p>
    )
  return <div className='mv-diagram' dangerouslySetInnerHTML={{ __html: svg }} />
}

export const DiagramViewer = (props: DiagramProps) => (
  <ZoomPane labels={props.labels}>
    <Diagram {...props} />
  </ZoomPane>
)
