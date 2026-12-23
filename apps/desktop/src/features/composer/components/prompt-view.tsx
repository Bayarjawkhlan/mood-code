import { Compartment, EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { Trans } from '@lingui/react/macro'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { colorScheme } from '@/features/editor/utils'
import { useRevealable } from '@/features/threads/reveal'
import type { PromptImage } from '@/features/workspace/types'
import { cn } from '@/lib/utils'
import { imagesToTokens } from '../prompt-text'
import { chipImages, composerActions, promptExtensions, sentPromptTheme, skillNames } from '../utils'
import { ImageThumbnails } from './image-thumbnails'
import { ImageViewer } from './image-viewer'

const COLLAPSED_PX = 288

type PromptViewProps = {
  text: string
  images: ReadonlyArray<PromptImage>
  names: ReadonlySet<string>
  // Changes when find goes to this prompt, which shows all of it.
  revealAt?: number | null
}

export const PromptView = ({ text, images, names, revealAt = null }: PromptViewProps) => {
  const hostRef = useRef<HTMLDivElement>(null)
  const viewRef = useRef<EditorView | null>(null)
  const namesCompartment = useRef(new Compartment())
  const namesRef = useRef(names)
  const [viewerIndex, setViewerIndex] = useState<number | null>(null)
  const [isLong, setIsLong] = useState(false)
  const [isExpanded, setIsExpanded] = useRevealable(false, true, revealAt)

  const chips = useMemo(
    () =>
      images.map((image, index) => ({
        id: String(index),
        name: image.name,
        previewUrl: `data:${image.mediaType};base64,${image.dataBase64}`
      })),
    [images]
  )

  useLayoutEffect(() => {
    namesRef.current = names
  })

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    const view = new EditorView({
      parent: host,
      state: EditorState.create({
        doc: imagesToTokens(
          text,
          chips.map((chip) => chip.id)
        ),
        extensions: [
          EditorState.readOnly.of(true),
          EditorView.editable.of(false),
          EditorView.lineWrapping,
          promptExtensions,
          sentPromptTheme,
          colorScheme(),
          namesCompartment.current.of(skillNames.of(namesRef.current)),
          chipImages.of(new Map(chips.map((chip) => [chip.id, chip]))),
          composerActions.of({ openImage: (id) => setViewerIndex(Number(id)) })
        ]
      })
    })
    viewRef.current = view
    const observer = new ResizeObserver(() => setIsLong(view.contentDOM.offsetHeight > COLLAPSED_PX))
    observer.observe(view.contentDOM)
    return () => {
      observer.disconnect()
      view.destroy()
      viewRef.current = null
    }
  }, [text, chips])

  useEffect(() => {
    viewRef.current?.dispatch({ effects: namesCompartment.current.reconfigure(skillNames.of(names)) })
  }, [names])

  const isCollapsed = isLong && !isExpanded
  return (
    <div className='flex min-w-0 flex-col gap-2'>
      {chips.length > 0 ? <ImageThumbnails images={chips} onOpen={setViewerIndex} /> : null}
      {text ? (
        <div
          ref={hostRef}
          style={isCollapsed ? { maxHeight: COLLAPSED_PX } : undefined}
          className={cn(
            'min-w-0 select-text',
            isCollapsed && 'overflow-hidden mask-b-from-[calc(100%-3rem)] mask-b-to-100%'
          )}
        />
      ) : null}
      {isLong ? (
        <button
          type='button'
          onClick={() => setIsExpanded((expanded) => !expanded)}
          className='self-start text-xs text-muted-foreground hover:text-foreground'
        >
          {isExpanded ? <Trans>Show less</Trans> : <Trans>Show more</Trans>}
        </button>
      ) : null}
      <ImageViewer
        images={chips}
        index={viewerIndex}
        onIndexChange={setViewerIndex}
        onClose={() => setViewerIndex(null)}
      />
    </div>
  )
}
