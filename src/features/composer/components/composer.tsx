import { acceptCompletion, autocompletion } from '@codemirror/autocomplete'
import { defaultKeymap, history, historyKeymap, insertNewline, insertNewlineAndIndent } from '@codemirror/commands'
import {
  deleteMarkupBackward,
  insertNewlineContinueMarkupCommand,
  markdown,
  markdownLanguage
} from '@codemirror/lang-markdown'
import { syntaxHighlighting } from '@codemirror/language'
import { languages } from '@codemirror/language-data'
import { Compartment, EditorState } from '@codemirror/state'
import { drawSelection, EditorView, keymap, placeholder as placeholderText } from '@codemirror/view'
import { ArrowUpIcon, PaperclipIcon, SquareIcon } from 'lucide-react'
import { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'

import type { ComposerImage, ComposerProps } from '../types'
import {
  commandSource,
  composerHighlight,
  composerTheme,
  hasDraggedFiles,
  insertAtCursor,
  isInsideCodeBlock,
  mentionHighlight,
  mentionSource,
  readImageFiles,
  registerComposerSubmit,
  recallAnnotation,
  renderCompletionDescription,
  replaceDoc
} from '../utils'

import { DictationButton } from './dictation-button'
import { ImageThumbnails } from './image-thumbnails'

const FILE_LIST_TTL_MS = 15_000

const continueMarkup = insertNewlineContinueMarkupCommand({ nonTightLists: false })

export const Composer = ({
  ref,
  placeholder = 'Ask anything. @ to mention a file, / for commands',
  autoFocus,
  isRunning = false,
  history: promptHistory,
  commands,
  modelSlot,
  dictationState = 'idle',
  dictationProgress,
  className,
  onSubmit,
  onStop,
  onChange,
  listFiles,
  onDictateStart,
  onDictateStop
}: ComposerProps) => {
  const hostRef = useRef<HTMLDivElement>(null)
  const viewRef = useRef<EditorView | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const placeholderCompartment = useRef(new Compartment())
  const recallIndex = useRef(-1)
  const fileCache = useRef<{ at: number; files: Promise<Array<string>> } | null>(null)
  const imagesRef = useRef<Array<ComposerImage>>([])
  const latest = useRef({ onSubmit, onChange, listFiles, commands, promptHistory })
  const [images, setImages] = useState<Array<ComposerImage>>([])
  const [hasText, setHasText] = useState(false)
  const [isDragging, setIsDragging] = useState(false)

  useLayoutEffect(() => {
    latest.current = { onSubmit, onChange, listFiles, commands, promptHistory }
    imagesRef.current = images
  })

  useEffect(() => {
    if (!hostRef.current) return
    const view = new EditorView({
      parent: hostRef.current,
      state: EditorState.create({
        extensions: [
          history(),
          drawSelection(),
          EditorView.lineWrapping,
          markdown({ base: markdownLanguage, codeLanguages: languages, addKeymap: false, completeHTMLTags: false }),
          syntaxHighlighting(composerHighlight),
          mentionHighlight,
          autocompletion({
            override: [commandSource(() => latest.current.commands ?? []), mentionSource(getFiles)],
            icons: false,
            maxRenderedOptions: 80,
            addToOptions: [{ render: renderCompletionDescription, position: 90 }]
          }),
          composerTheme,
          placeholderCompartment.current.of(placeholderText(placeholder)),
          EditorView.contentAttributes.of({ 'data-composer-input': '', 'aria-label': 'Message' }),
          keymap.of([
            { key: 'Tab', run: acceptCompletion },
            {
              key: 'Enter',
              run: (target) =>
                isInsideCodeBlock(target.state) ? insertNewlineAndIndent(target) : continueMarkup(target) || submit()
            },
            { key: 'Shift-Enter', run: insertNewline },
            { key: 'Backspace', run: deleteMarkupBackward },
            { key: 'ArrowUp', run: recallOlder },
            { key: 'ArrowDown', run: recallNewer },
            ...historyKeymap,
            ...defaultKeymap
          ]),
          EditorView.updateListener.of((update) => {
            if (!update.docChanged) return
            if (!update.transactions.some((transaction) => transaction.annotation(recallAnnotation))) {
              recallIndex.current = -1
            }
            const text = update.state.doc.toString()
            setHasText(text.trim().length > 0)
            latest.current.onChange?.(text)
          })
        ]
      })
    })
    viewRef.current = view
    const unregisterSubmit = registerComposerSubmit(view.contentDOM, submit)
    if (autoFocus) view.focus()
    return () => {
      unregisterSubmit()
      view.destroy()
      viewRef.current = null
    }
    // Created once on purpose: props reach the view through `latest` and the placeholder compartment.
  }, [])

  useEffect(() => {
    viewRef.current?.dispatch({ effects: placeholderCompartment.current.reconfigure(placeholderText(placeholder)) })
  }, [placeholder])

  useImperativeHandle(
    ref,
    () => ({
      focus: () => viewRef.current?.focus(),
      setText: (text, nextImages) => {
        const view = viewRef.current
        if (view) replaceDoc(view, text)
        setImages(nextImages ?? [])
        view?.focus()
      },
      insertText: (text) => {
        const view = viewRef.current
        if (!view) return
        insertAtCursor(view, text)
        view.focus()
      },
      clear: () => clear()
    }),
    []
  )

  const getFiles = () => {
    const fetchFiles = latest.current.listFiles
    if (!fetchFiles) return Promise.resolve<Array<string>>([])
    const cached = fileCache.current
    if (cached && Date.now() - cached.at < FILE_LIST_TTL_MS) return cached.files
    const files = fetchFiles().catch((error: unknown) => {
      console.error('Could not list files for @ mentions', error)
      fileCache.current = null
      return []
    })
    fileCache.current = { at: Date.now(), files }
    return files
  }

  const clear = () => {
    const view = viewRef.current
    if (view) replaceDoc(view, '')
    recallIndex.current = -1
    setImages([])
  }

  const submit = () => {
    const view = viewRef.current
    if (!view) return true
    const text = view.state.doc.toString().trim()
    const attached = imagesRef.current
    if (!text && attached.length === 0) return true
    if (latest.current.onSubmit({ text, images: attached }) !== false) clear()
    return true
  }

  const recallOlder = (view: EditorView) => {
    const entries = latest.current.promptHistory ?? []
    const { main } = view.state.selection
    if (entries.length === 0 || !main.empty) return false
    const isBrowsing = recallIndex.current >= 0
    if (isBrowsing ? view.state.doc.lineAt(main.head).number > 1 : view.state.doc.length > 0) return false
    const next = recallIndex.current + 1
    if (next >= entries.length) return true
    recallIndex.current = next
    replaceDoc(view, entries[entries.length - 1 - next] ?? '', true)
    return true
  }

  const recallNewer = (view: EditorView) => {
    if (recallIndex.current < 0) return false
    const entries = latest.current.promptHistory ?? []
    const { main } = view.state.selection
    if (!main.empty || view.state.doc.lineAt(main.head).number < view.state.doc.lines) return false
    const next = recallIndex.current - 1
    recallIndex.current = next
    replaceDoc(view, next < 0 ? '' : (entries[entries.length - 1 - next] ?? ''), true)
    return true
  }

  const addFiles = async (files: Array<File>) => {
    if (files.length === 0) return
    try {
      const { images: added, rejected } = await readImageFiles(files)
      if (rejected.length > 0) toast.error(`Only images can be attached: ${rejected.join(', ')}`)
      if (added.length > 0) setImages((current) => [...current, ...added])
    } catch (error) {
      toast.error(`Could not attach the image: ${String(error)}`)
    }
  }

  const handlePasteCapture = (event: React.ClipboardEvent) => {
    const files = Array.from(event.clipboardData.files)
    if (files.length === 0) return
    event.preventDefault()
    event.stopPropagation()
    void addFiles(files)
  }

  const handleDragOverCapture = (event: React.DragEvent) => {
    if (!hasDraggedFiles(event)) return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'copy'
    setIsDragging(true)
  }

  const handleDragLeave = (event: React.DragEvent) => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setIsDragging(false)
  }

  // Capture phase so CodeMirror never sees file drops; it would insert the file's bytes as text.
  const handleDropCapture = (event: React.DragEvent) => {
    setIsDragging(false)
    if (!hasDraggedFiles(event)) return
    event.preventDefault()
    event.stopPropagation()
    void addFiles(Array.from(event.dataTransfer.files))
    viewRef.current?.focus()
  }

  const handlePickFiles = (event: React.ChangeEvent<HTMLInputElement>) => {
    void addFiles(Array.from(event.target.files ?? []))
    event.target.value = ''
    viewRef.current?.focus()
  }

  const handleRemoveImage = (id: string) => {
    setImages((current) => current.filter((image) => image.id !== id))
    viewRef.current?.focus()
  }

  const handleCardMouseDown = (event: React.MouseEvent) => {
    if (event.target !== event.currentTarget) return
    event.preventDefault()
    viewRef.current?.focus()
  }

  const handleDictate = async () => {
    const view = viewRef.current
    if (!view || !onDictateStart || !onDictateStop) return
    try {
      if (dictationState === 'idle') {
        await onDictateStart()
      } else if (dictationState === 'recording') {
        const text = (await onDictateStop()).trim()
        if (text) insertAtCursor(view, text)
        view.focus()
      }
    } catch (error) {
      toast.error(`Dictation failed: ${String(error)}`)
    }
  }

  const canSend = hasText || images.length > 0
  const showStop = isRunning && !canSend

  return (
    <div
      onPasteCapture={handlePasteCapture}
      onDragOverCapture={handleDragOverCapture}
      onDragLeave={handleDragLeave}
      onDropCapture={handleDropCapture}
      onMouseDown={handleCardMouseDown}
      className={cn(
        'relative flex cursor-text flex-col rounded-2xl border bg-card shadow-sm transition-colors focus-within:border-muted-foreground/35',
        isDragging && 'border-ring/70 bg-accent',
        className
      )}
    >
      {images.length > 0 && <ImageThumbnails images={images} onRemove={handleRemoveImage} />}
      <div ref={hostRef} onMouseDown={handleCardMouseDown} className="min-w-0 px-4 pt-3 pb-1 select-text" />
      <div onMouseDown={handleCardMouseDown} className="flex items-center gap-1 px-2 pt-1 pb-2">
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          multiple
          hidden
          tabIndex={-1}
          onChange={handlePickFiles}
        />
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label="Attach images"
              onClick={() => fileInputRef.current?.click()}
              className="rounded-full text-muted-foreground hover:text-foreground"
            >
              <PaperclipIcon />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="top">Attach images</TooltipContent>
        </Tooltip>
        <div onMouseDown={handleCardMouseDown} className="flex-1 self-stretch" />
        {modelSlot}
        {onDictateStart && onDictateStop && (
          <DictationButton
            state={dictationState}
            progress={dictationProgress}
            onClick={() => void handleDictate()}
          />
        )}
        {showStop ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                variant="secondary"
                size="icon-sm"
                aria-label="Stop"
                onClick={onStop}
                className="rounded-full"
              >
                <SquareIcon className="size-3 fill-current" />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="top">Stop</TooltipContent>
          </Tooltip>
        ) : (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                size="icon-sm"
                aria-label={isRunning ? 'Queue message' : 'Send'}
                disabled={!canSend}
                onClick={() => submit()}
                className="rounded-full"
              >
                <ArrowUpIcon />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="top">{isRunning ? 'Queue (Enter)' : 'Send (Enter)'}</TooltipContent>
          </Tooltip>
        )}
      </div>
    </div>
  )
}
