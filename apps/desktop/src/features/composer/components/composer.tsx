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
import { EditorView, drawSelection, keymap, placeholder as placeholderText } from '@codemirror/view'
import { Trans, useLingui } from '@lingui/react/macro'
import type { PhysicalPosition } from '@tauri-apps/api/dpi'
import { getCurrentWebview } from '@tauri-apps/api/webview'
import { open } from '@tauri-apps/plugin-dialog'
import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { colorScheme } from '@/features/editor/utils'
import { useSettings } from '@/features/settings/store'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { keys } from '@/features/shortcuts/utils'
import { ipc } from '@/lib/ipc'
import { cn } from '@/lib/utils'
import { ArrowUpIcon, FileIcon, FolderIcon, PaperclipIcon, SquareIcon } from 'lucide-react'
import type { ComposerAttachment, ComposerImage, ComposerProps } from '../types'
import {
  attachedFiles,
  attachedImage,
  attachmentToken,
  commandName,
  commandSource,
  composerHighlight,
  composerTheme,
  deleteFileChipBackward,
  fileChips,
  insertAtCursor,
  isInsideCodeBlock,
  mentionHighlight,
  mentionSource,
  readImageFiles,
  recallAnnotation,
  registerComposer,
  renderCompletionDescription,
  replaceDoc,
  skillChips,
  skillNames,
  tokenPaths,
  unchipBackward
} from '../utils'
import { DictationButton } from './dictation-button'
import { ImageThumbnails } from './image-thumbnails'

const FILE_LIST_TTL_MS = 15_000

const ENTER = keys('Enter')

const composerAttributes = (label: string) =>
  EditorView.contentAttributes.of({ 'data-composer-input': '', 'aria-label': label })

const continueMarkup = insertNewlineContinueMarkupCommand({ nonTightLists: false })

export const Composer = ({
  ref,
  placeholder: placeholderProp,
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
  const { t } = useLingui()
  const placeholder = placeholderProp ?? t`Ask anything. @ to mention a file, / for commands`
  const messageLabel = t`Message`

  const sendWith = useSettings((state) => state.sendWith)

  const cardRef = useRef<HTMLDivElement>(null)
  const hostRef = useRef<HTMLDivElement>(null)
  const viewRef = useRef<EditorView | null>(null)
  const placeholderCompartment = useRef(new Compartment())
  const namesCompartment = useRef(new Compartment())
  const labelCompartment = useRef(new Compartment())
  const attachedCompartment = useRef(new Compartment())
  const recallIndex = useRef(-1)
  const fileCache = useRef<{ at: number; files: Promise<Array<string>> } | null>(null)
  const imagesRef = useRef<Array<ComposerImage>>([])
  const attachmentsRef = useRef<Array<ComposerAttachment>>([])
  const latest = useRef({
    onSubmit,
    onChange,
    listFiles,
    commands,
    promptHistory,
    placeholder,
    messageLabel,
    autoFocus
  })
  const dictateRef = useRef(() => {})
  const addPathsRef = useRef<(paths: Array<string>) => Promise<void>>(() => Promise.resolve())
  const [images, setImages] = useState<Array<ComposerImage>>([])
  const [hasText, setHasText] = useState(false)
  const [isDragging, setIsDragging] = useState(false)

  const getFiles = useCallback(() => {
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
  }, [])

  const setAttached = useCallback((next: Array<ComposerAttachment>) => {
    attachmentsRef.current = next
    const byPath = new Map(next.map((attachment) => [attachment.path, attachment]))
    viewRef.current?.dispatch({ effects: attachedCompartment.current.reconfigure(attachedFiles.of(byPath)) })
  }, [])

  const clear = useCallback(() => {
    const view = viewRef.current
    setAttached([])
    if (view) replaceDoc(view, '')
    recallIndex.current = -1
    setImages([])
  }, [setAttached])

  const submit = useCallback(() => {
    const view = viewRef.current
    if (!view) return true
    const text = view.state.doc.toString().trim()
    const attached = imagesRef.current
    const mentioned = tokenPaths(text)
    const paths = attachmentsRef.current.filter((attachment) => mentioned.has(attachment.path))
    if (!text && attached.length === 0 && paths.length === 0) return true
    if (latest.current.onSubmit({ text, images: attached, attachments: paths }) !== false) clear()
    return true
  }, [clear])

  const recallOlder = useCallback((view: EditorView) => {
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
  }, [])

  const recallNewer = useCallback((view: EditorView) => {
    if (recallIndex.current < 0) return false
    const entries = latest.current.promptHistory ?? []
    const { main } = view.state.selection
    if (!main.empty || view.state.doc.lineAt(main.head).number < view.state.doc.lines) return false
    const next = recallIndex.current - 1
    recallIndex.current = next
    replaceDoc(view, next < 0 ? '' : (entries[entries.length - 1 - next] ?? ''), true)
    return true
  }, [])

  const addPaths = async (paths: Array<string>) => {
    if (paths.length === 0) return
    try {
      const inspected = await ipc.agentInspectPaths(paths)
      const added = inspected.flatMap((entry) => (entry.image ? [attachedImage(entry.name, entry.image)] : []))
      if (added.length > 0) setImages((current) => [...current, ...added])
      const files = inspected
        .filter((entry) => entry.image === null)
        .map(({ path, name, isDir, size }): ComposerAttachment => ({ path, name, isDir, size }))
      const view = viewRef.current
      if (view && files.length > 0) {
        const current = attachmentsRef.current
        setAttached([...current, ...files.filter((file) => !current.some((existing) => existing.path === file.path))])
        insertAtCursor(view, `${files.map((file) => attachmentToken(file.path)).join(' ')} `)
      }
    } catch (error) {
      const reason = String(error)
      toast.error(t`Could not attach: ${reason}`)
    }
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
      const reason = String(error)
      toast.error(t`Dictation failed: ${reason}`)
    }
  }

  useLayoutEffect(() => {
    latest.current = { onSubmit, onChange, listFiles, commands, promptHistory, placeholder, messageLabel, autoFocus }
    dictateRef.current = () => void handleDictate()
    addPathsRef.current = addPaths
    imagesRef.current = images
  })

  useEffect(() => {
    if (!hostRef.current) return
    const initial = latest.current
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
          namesCompartment.current.of(skillNames.of(new Set((initial.commands ?? []).map(commandName)))),
          skillChips,
          attachedCompartment.current.of(attachedFiles.of(new Map())),
          fileChips,
          autocompletion({
            override: [commandSource(() => latest.current.commands ?? []), mentionSource(getFiles)],
            icons: false,
            maxRenderedOptions: 80,
            addToOptions: [{ render: renderCompletionDescription, position: 90 }]
          }),
          composerTheme,
          colorScheme(),
          placeholderCompartment.current.of(placeholderText(initial.placeholder)),
          labelCompartment.current.of(composerAttributes(initial.messageLabel)),
          keymap.of([
            { key: 'Tab', run: acceptCompletion },
            {
              key: 'Enter',
              run: (target) => {
                if (isInsideCodeBlock(target.state)) return insertNewlineAndIndent(target)
                if (continueMarkup(target)) return true
                // With ⌘Enter to send, the thread.send shortcut sends and Enter is a plain new line.
                return useSettings.getState().sendWith === 'enter' ? submit() : insertNewline(target)
              }
            },
            { key: 'Shift-Enter', run: insertNewline },
            {
              key: 'Backspace',
              run: (target) => deleteFileChipBackward(target) || unchipBackward(target) || deleteMarkupBackward(target)
            },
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
    const unregister = registerComposer(view.contentDOM, { submit, dictate: () => dictateRef.current() })
    if (initial.autoFocus) view.focus()
    return () => {
      unregister()
      view.destroy()
      viewRef.current = null
    }
    // Every dependency is stable, so the view is created once; props reach it through `latest` and the compartments.
  }, [getFiles, submit, recallOlder, recallNewer])

  useEffect(() => {
    viewRef.current?.dispatch({ effects: placeholderCompartment.current.reconfigure(placeholderText(placeholder)) })
  }, [placeholder])

  useEffect(() => {
    viewRef.current?.dispatch({ effects: labelCompartment.current.reconfigure(composerAttributes(messageLabel)) })
  }, [messageLabel])

  const commandKey = (commands ?? []).map(commandName).join('\n')
  useEffect(() => {
    const names = new Set(commandKey ? commandKey.split('\n') : [])
    viewRef.current?.dispatch({ effects: namesCompartment.current.reconfigure(skillNames.of(names)) })
  }, [commandKey])

  // The window's native drag and drop gives file paths, which HTML drop events do not. Each composer hit-tests its
  // pane's drop zone; zones never overlap, so only one composer takes a drop.
  useEffect(() => {
    const isOver = (position: PhysicalPosition) => {
      const card = cardRef.current
      if (!card) return false
      const zone = card.closest('[data-drop-zone]') ?? card
      const { x, y } = position.toLogical(window.devicePixelRatio)
      const rect = zone.getBoundingClientRect()
      return rect.width > 0 && x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom
    }
    let isDisposed = false
    let unlisten: (() => void) | undefined
    getCurrentWebview()
      .onDragDropEvent(({ payload }) => {
        switch (payload.type) {
          case 'enter':
          case 'over':
            setIsDragging(isOver(payload.position))
            return
          case 'drop':
            setIsDragging(false)
            if (isOver(payload.position)) void addPathsRef.current(payload.paths)
            return
          case 'leave':
            setIsDragging(false)
        }
      })
      .then((stop) => {
        if (isDisposed) stop()
        else unlisten = stop
      })
      .catch((error: unknown) => console.error('Could not listen for dropped files', error))
    return () => {
      isDisposed = true
      unlisten?.()
    }
  }, [])

  useImperativeHandle(
    ref,
    () => ({
      focus: () => viewRef.current?.focus(),
      setText: (text, nextImages) => {
        const view = viewRef.current
        setAttached([])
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
    [clear, setAttached]
  )

  const addFiles = async (files: Array<File>) => {
    if (files.length === 0) return
    try {
      const { images: added, rejected } = await readImageFiles(files)
      if (rejected.length > 0) {
        const names = rejected.join(', ')
        toast.error(t`Only images can be attached: ${names}`)
      }
      if (added.length > 0) setImages((current) => [...current, ...added])
    } catch (error) {
      const reason = String(error)
      toast.error(t`Could not attach the image: ${reason}`)
    }
  }

  const handlePasteCapture = (event: React.ClipboardEvent) => {
    const files = Array.from(event.clipboardData.files)
    if (files.length === 0) return
    event.preventDefault()
    event.stopPropagation()
    void addFiles(files)
  }

  const handlePick = async (kind: 'files' | 'folder') => {
    try {
      const picked =
        kind === 'files'
          ? await open({ multiple: true, title: t`Attach files` })
          : await open({ directory: true, multiple: true, title: t`Attach folders` })
      if (picked) await addPaths(picked)
    } catch (error) {
      const reason = String(error)
      toast.error(t`Could not open the picker: ${reason}`)
    }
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

  const canSend = hasText || images.length > 0
  const showStop = isRunning && !canSend

  return (
    <div
      ref={cardRef}
      onPasteCapture={handlePasteCapture}
      onMouseDown={handleCardMouseDown}
      className={cn(
        'relative flex cursor-text flex-col rounded-2xl border bg-card shadow-sm transition-colors focus-within:border-muted-foreground/35',
        isDragging && 'border-ring/70 bg-accent',
        className
      )}
    >
      {images.length > 0 && <ImageThumbnails images={images} onRemove={handleRemoveImage} />}
      <div ref={hostRef} onMouseDown={handleCardMouseDown} className='min-w-0 px-4 pt-3 pb-1 select-text' />
      <div onMouseDown={handleCardMouseDown} className='flex items-center gap-1 px-2 pt-1 pb-2'>
        <DropdownMenu>
          <IconTooltip label={t`Attach files or a folder`} side='top'>
            <DropdownMenuTrigger asChild>
              <Button
                type='button'
                variant='ghost'
                size='icon-sm'
                aria-label={t`Attach`}
                className='rounded-full text-muted-foreground hover:text-foreground'
              >
                <PaperclipIcon />
              </Button>
            </DropdownMenuTrigger>
          </IconTooltip>
          <DropdownMenuContent side='top' align='start' onCloseAutoFocus={(event) => event.preventDefault()}>
            <DropdownMenuItem onSelect={() => void handlePick('files')}>
              <FileIcon />
              <Trans>Files…</Trans>
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => void handlePick('folder')}>
              <FolderIcon />
              <Trans>Folder…</Trans>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <div onMouseDown={handleCardMouseDown} className='flex-1 self-stretch' />
        {modelSlot}
        {onDictateStart && onDictateStop && (
          <DictationButton state={dictationState} progress={dictationProgress} onClick={() => void handleDictate()} />
        )}
        {showStop ? (
          <IconTooltip label={t`Stop`} command='thread.stop' side='top'>
            <Button
              type='button'
              variant='secondary'
              size='icon-sm'
              aria-label={t`Stop`}
              onClick={onStop}
              className='rounded-full'
            >
              <SquareIcon className='size-3 fill-current' />
            </Button>
          </IconTooltip>
        ) : (
          <IconTooltip
            label={isRunning ? t`Queue` : t`Send`}
            command={sendWith === 'modEnter' ? 'thread.send' : undefined}
            combo={sendWith === 'enter' ? ENTER : undefined}
            side='top'
          >
            {/* A disabled button fires no pointer events, so the wrapper keeps the tooltip working. */}
            <span className='inline-flex'>
              <Button
                type='button'
                size='icon-sm'
                aria-label={isRunning ? t`Queue message` : t`Send`}
                disabled={!canSend}
                onClick={() => submit()}
                className='rounded-full'
              >
                <ArrowUpIcon />
              </Button>
            </span>
          </IconTooltip>
        )}
      </div>
    </div>
  )
}
