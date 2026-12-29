import { useMemo, useRef, useState } from 'react'
import type { ComponentType } from 'react'
import { DEFAULT_LABELS } from './labels'
import type { ViewerLabels } from './labels'
import { parseNotebook } from './notebook'
import type { NotebookCell, NotebookOutput } from './notebook'

export type MarkdownComponent = ComponentType<{ text: string }>

// Scripts never run in it: the frame has no `allow-scripts`, which also makes `allow-same-origin` safe. That one is
// needed to read the height.
const OUTPUT_SANDBOX = 'allow-same-origin'

const OUTPUT_CSP = "default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:"

const MAX_OUTPUT_HEIGHT = 600

const outputPage = (html: string, { color, font }: { color: string; font: string }) =>
  `<!doctype html><meta http-equiv="Content-Security-Policy" content="${OUTPUT_CSP}"><style>` +
  `:root{color:${color};font:13px ${font}}body{margin:0;overflow-x:auto}table{border-collapse:collapse}` +
  `th,td{border:1px solid color-mix(in srgb,currentColor 25%,transparent);padding:3px 8px;text-align:right}` +
  `</style>${html}`

const HtmlOutput = ({ html, title }: { html: string; title: string }) => {
  const hostRef = useRef<HTMLDivElement>(null)
  const [height, setHeight] = useState(40)
  const [page, setPage] = useState<string | null>(null)

  const handleHost = (host: HTMLDivElement | null) => {
    hostRef.current = host
    if (!host || page !== null) return
    const { color, fontFamily } = getComputedStyle(host)
    setPage(outputPage(html, { color, font: fontFamily.replace(/["<>]/g, "'") }))
  }

  return (
    <div ref={handleHost}>
      {page === null ? null : (
        <iframe
          title={title}
          srcDoc={page}
          sandbox={OUTPUT_SANDBOX}
          className='mv-html'
          style={{ height }}
          onLoad={(event) => {
            const content = event.currentTarget.contentDocument?.documentElement.scrollHeight ?? height
            setHeight(Math.min(content + 2, MAX_OUTPUT_HEIGHT))
          }}
        />
      )}
    </div>
  )
}

type OutputProps = { output: NotebookOutput; Markdown: MarkdownComponent; labels: ViewerLabels }

const Output = ({ output, Markdown, labels }: OutputProps) => {
  switch (output.type) {
    case 'text':
      return <pre className={output.isError ? 'mv-output mv-error' : 'mv-output'}>{output.text}</pre>
    case 'image':
      return <img src={output.src} alt={labels.output} className='mv-picture' />
    case 'html':
      return <HtmlOutput key={output.html} html={output.html} title={labels.output} />
    case 'markdown':
      return <Markdown text={output.text} />
  }
}

type CellViewProps = { cell: NotebookCell; Markdown: MarkdownComponent; labels: ViewerLabels }

const CellView = ({ cell, Markdown, labels }: CellViewProps) => {
  switch (cell.type) {
    case 'markdown':
      return (
        <div className='mv-note'>
          <Markdown text={cell.text} />
        </div>
      )
    case 'raw':
      return <pre className='mv-output'>{cell.text}</pre>
    case 'code':
      return (
        <div className='mv-code'>
          <span aria-hidden className='mv-prompt'>
            [{cell.count ?? ' '}]
          </span>
          <div className='mv-code-body'>
            <pre className='mv-source'>{cell.text}</pre>
            {cell.outputs.map((output, index) => (
              <Output key={index} output={output} Markdown={Markdown} labels={labels} />
            ))}
          </div>
        </div>
      )
  }
}

type NotebookViewerProps = { text: string; Markdown: MarkdownComponent; maxCells?: number; labels?: ViewerLabels }

export const NotebookViewer = ({ text, Markdown, maxCells, labels = DEFAULT_LABELS }: NotebookViewerProps) => {
  const notebook = useMemo(() => parseNotebook(text), [text])
  if (notebook === null || notebook.cells.length === 0)
    return (
      <p className='mv-message' role='status'>
        {notebook === null ? labels.notebookFailed : labels.emptyNotebook}
      </p>
    )
  return (
    <div className='mv-notebook'>
      {notebook.cells.slice(0, maxCells).map((cell, index) => (
        <CellView key={index} cell={cell} Markdown={Markdown} labels={labels} />
      ))}
    </div>
  )
}
