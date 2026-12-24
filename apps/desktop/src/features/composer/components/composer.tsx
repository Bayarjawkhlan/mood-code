import { acceptCompletion, autocompletion } from '@codemirror/autocomplete'
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands'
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
import { Spinner } from '@/components/ui/spinner'
import { colorScheme } from '@/features/editor/extensions'
import { useSettings } from '@/features/settings/store'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { keys } from '@/features/shortcuts/utils'
import { ipc } from '@/lib/ipc'
import { cn } from '@/lib/utils'
import { ArrowUpIcon, FileIcon, FolderIcon, PaperclipIcon, SquareIcon } from 'lucide-react'
import { createComposingQueue } from '../composing'
import {
  addDictated,
  beginDictation,
  dictatedText,
  endDictation,
  insertDictated,
  removeDictated
} from '../dictated-text'
import { enterKey } from '../input'
import {
  backspaceAtBlock,
  dedentInBlock,
  deleteForwardAtBlock,
  deleteListMarker,
  indentInBlock,
  markdownNewline
} from '../markdown'
import { imageIdsIn, imagesToTokens, serializeImages } from '../prompt-text'
import { closeSuggestions, suggestionMenu } from '../suggestion-menu'
import type { AttachKind, ComposerAttachment, ComposerImage, ComposerProps } from '../types'
import {
  addToDraft,
  attachedFiles,
  attachedImage,
  attachmentToken,
  chipImages,
  commandName,
  commandSource,
  composerActions,
  composerDrafts,
  deleteFileChipBackward,
  fenceLanguageAt,
  insertAtCursor,
  insertImageTokens,
  leaveCodeBlockDown,
  mentionSource,
  promptExtensions,
  readImageFiles,
  recallAnnotation,
  registerComposer,
  removeImageTokens,
  renderCompletionDescription,
  replaceDoc,
  setFenceLanguage,
  showDraft,
  showLostDictation,
  skillNames,
  tokenPaths,
  unchipBackward
} from '../utils'
import { DictationButton } from './dictation-button'
import { DictationNotice } from './dictation-notice'
import { ImageThumbnails } from './image-thumbnails'
import { ImageViewer } from './image-viewer'
import { LanguagePicker } from './language-picker'

const FILE_LIST_TTL_MS = 15_000

const ENTER = keys('Enter')

const composerAttributes = (label: string) =>
  EditorView.contentAttributes.of({ 'data-composer-input': '', 'aria-label': label })

type LanguagePick = { from: number; anchor: HTMLElement; value: string }

const sameIds = (images: Array<ComposerImage>, ids: Array<string>) =>
  images.length === ids.length && images.every((image, index) => image.id === ids[index])

export const Composer = ({
  ref,
  placeholder: placeholderProp,
  autoFocus,
  isRunning = false,
  hasActions = true,
  history: promptHistory,
  draftKey,
  commands,
  modelSlot,
  isHidden = false,
  dictation,
  offerPrompts,
  className,
  onSubmit,
  sendsNow = false,
  onStop,
  onChange,
  listFiles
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
  const imagesCompartment = useRef(new Compartment())
  // Every image this composer has held, by id. The chips in the text decide which are attached, so undoing a
  // deleted chip brings its image back.
  const imageRegistry = useRef(new Map<string, ComposerImage>())
  const pickerFocused = useRef(false)
  const recallIndex = useRef(-1)
  const fileCache = useRef<{ at: number; files: Promise<Array<string>> } | null>(null)
  const attachmentsRef = useRef<Array<ComposerAttachment>>([])
  const isMicrophoneOn = dictation?.state === 'starting' || dictation?.state === 'recording'
  const isDictating = isMicrophoneOn || dictation?.state === 'transcribing'
  const isFinishing = dictation?.isFinishing ?? false
  const latest = useRef({
    offerPrompts,
    isDictating: isDictating || isFinishing,
    onSubmit,
    isRunning,
    onChange,
    listFiles,
    commands,
    promptHistory,
    draftKey,
    placeholder,
    messageLabel,
    autoFocus
  })
  const dictateRef = useRef(() => {})
  const cancelDictationRef = useRef((): boolean => false)
  const dictationRef = useRef(dictation)
  const [composing] = useState(createComposingQueue)
  const addPathsRef = useRef<(paths: Array<string>, atCursor: boolean) => Promise<void>>(() => Promise.resolve())
  const pickRef = useRef<(kind: AttachKind) => Promise<void>>(() => Promise.resolve())
  const [images, setImages] = useState<Array<ComposerImage>>([])
  const [hasText, setHasText] = useState(false)
  const [isDragging, setIsDragging] = useState(false)
  const [viewerIndex, setViewerIndex] = useState<number | null>(null)
  const [isThinking, setIsThinking] = useState(false)
  const [languagePick, setLanguagePick] = useState<LanguagePick | null>(null)
  const openImageRef = useRef((_id: string) => {})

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

  const registerImages = useCallback((added: Array<ComposerImage>) => {
    for (const image of added) imageRegistry.current.set(image.id, image)
    const registry = new Map(imageRegistry.current)
    viewRef.current?.dispatch({ effects: imagesCompartment.current.reconfigure(chipImages.of(registry)) })
  }, [])

  const clear = useCallback(() => {
    const view = viewRef.current
    setAttached([])
    if (view) replaceDoc(view, '')
    recallIndex.current = -1
  }, [setAttached])

  const onceComposed = useCallback(
    (change: () => void) => composing.run(viewRef.current?.compositionStarted ?? false, change),
    [composing]
  )

  const send = useCallback(
    (isOtherWay: boolean) => {
      const view = viewRef.current
      if (!view) return
      const { text, images: attached } = serializeImages(view.state.doc.toString().trim(), imageRegistry.current)
      const mentioned = tokenPaths(text)
      const paths = attachmentsRef.current.filter((attachment) => mentioned.has(attachment.path))
      if (!text && attached.length === 0 && paths.length === 0) return
      if (latest.current.onSubmit({ text, images: attached, attachments: paths }, isOtherWay) !== false) clear()
    },
    [clear]
  )

  const submit = useCallback(
    (isOtherWay = false) => {
      const view = viewRef.current
      const key = latest.current.draftKey
      const sendHere = () => {
        if (viewRef.current === view && latest.current.draftKey === key) send(isOtherWay)
      }
      if (dictationRef.current) dictationRef.current.finish(() => onceComposed(sendHere))
      else sendHere()
      return true
    },
    [send, onceComposed]
  )

  const addImages = (added: Array<ComposerImage>, atCursor: boolean) => {
    const view = viewRef.current
    if (!view || added.length === 0) return
    registerImages(added)
    insertImageTokens(
      view,
      added.map((image) => image.id),
      atCursor
    )
  }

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

  const addPaths = async (paths: Array<string>, atCursor: boolean) => {
    if (paths.length === 0) return
    try {
      const inspected = await ipc.agentInspectPaths(paths)
      const added = inspected.flatMap((entry) => (entry.image ? [attachedImage(entry.name, entry.image)] : []))
      addImages(added, atCursor)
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

  const handlePick = async (kind: AttachKind) => {
    try {
      const picked =
        kind === 'files'
          ? await open({ multiple: true, title: t`Attach files` })
          : await open({ directory: true, multiple: true, title: t`Attach folders` })
      if (picked) await addPaths(picked, pickerFocused.current)
    } catch (error) {
      const reason = String(error)
      toast.error(t`Could not open the picker: ${reason}`)
    }
  }

  const handleDictate = () => {
    const view = viewRef.current
    if (!view || !dictation || dictation.state === 'transcribing') return
    if (isMicrophoneOn) {
      dictation.stop()
      view.focus()
      return
    }
    // The thread can change while the model works, by a new composer or a new draft in this one.
    const isShown = () => viewRef.current === view && latest.current.draftKey === draftKey
    view.dispatch(beginDictation(view.state))
    if (dictation.state === 'idle') view.focus()
    void dictation.start({
      onPiece: (piece) =>
        onceComposed(() => {
          if (isShown() && view.state.field(dictatedText)) view.dispatch(addDictated(view.state, piece))
          else if (draftKey !== undefined && piece.text !== '') addToDraft(draftKey, piece.text)
        }),
      onEnd: (text) =>
        onceComposed(() => {
          if (isShown()) view.dispatch(endDictation())
          else if (draftKey === undefined && text !== '') showLostDictation(text)
        })
    })
  }

  const handleCancelDictation = () => {
    const view = viewRef.current
    if (!view || !dictation || !isDictating) return false
    if (dictation.abandonFinish()) return true
    composing.clear()
    view.dispatch(removeDictated(view.state))
    dictation.cancel()
    return true
  }

  useLayoutEffect(() => {
    latest.current = {
      offerPrompts,
      isDictating: isDictating || isFinishing,
      onSubmit,
      isRunning,
      onChange,
      listFiles,
      commands,
      promptHistory,
      draftKey,
      placeholder,
      messageLabel,
      autoFocus
    }
    dictateRef.current = handleDictate
    cancelDictationRef.current = handleCancelDictation
    dictationRef.current = dictation
    addPathsRef.current = addPaths
    pickRef.current = handlePick
    openImageRef.current = (id) => {
      const index = images.findIndex((image) => image.id === id)
      if (index >= 0) setViewerIndex(index)
    }
  })

  useEffect(() => {
    if (!hostRef.current) return
    const initial = latest.current
    const suggestions = suggestionMenu(
      () => (latest.current.isDictating ? null : (latest.current.offerPrompts ?? null)),
      setIsThinking
    )
    const view = new EditorView({
      parent: hostRef.current,
      state: EditorState.create({
        extensions: [
          history(),
          dictatedText,
          EditorView.domEventHandlers({
            // The editor itself hears of the end after this handler.
            compositionend: () => void setTimeout(() => composing.flush(viewRef.current?.compositionStarted ?? false))
          }),
          drawSelection(),
          EditorView.lineWrapping,
          promptExtensions,
          namesCompartment.current.of(skillNames.of(new Set((initial.commands ?? []).map(commandName)))),
          attachedCompartment.current.of(attachedFiles.of(new Map())),
          imagesCompartment.current.of(chipImages.of(new Map())),
          composerActions.of({
            openImage: (id) => openImageRef.current(id),
            pickLanguage: (from, anchor) => {
              const value = fenceLanguageAt(view, from)
              if (value !== null) setLanguagePick({ from, anchor, value })
            }
          }),
          autocompletion({
            override: [commandSource(() => latest.current.commands ?? []), mentionSource(getFiles)],
            icons: false,
            maxRenderedOptions: 80,
            addToOptions: [{ render: renderCompletionDescription, position: 90 }]
          }),
          suggestions.extension,
          colorScheme(),
          placeholderCompartment.current.of(placeholderText(initial.placeholder)),
          labelCompartment.current.of(composerAttributes(initial.messageLabel)),
          keymap.of([
            { key: 'Tab', run: acceptCompletion },
            { key: 'Tab', run: indentInBlock, shift: dedentInBlock },
            { key: 'Tab', run: suggestions.open },
            // With ⌘Enter to send, the thread.send shortcut sends and Enter is a plain new line.
            {
              key: 'Enter',
              run: enterKey(
                () => useSettings.getState().sendWith === 'enter',
                () => submit()
              )
            },
            { key: 'Escape', run: () => cancelDictationRef.current() },
            { key: 'Alt-Enter', run: () => latest.current.isRunning && submit(true) },
            { key: 'Shift-Enter', run: markdownNewline },
            {
              key: 'Backspace',
              run: (target) =>
                backspaceAtBlock(target) ||
                deleteFileChipBackward(target) ||
                unchipBackward(target) ||
                deleteListMarker(target)
            },
            { key: 'Delete', run: deleteForwardAtBlock },
            { key: 'ArrowUp', run: recallOlder },
            { key: 'ArrowDown', run: (target) => leaveCodeBlockDown(target) || recallNewer(target) },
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
            const ids = imageIdsIn(text).filter((id) => imageRegistry.current.has(id))
            setImages((current) =>
              sameIds(current, ids) ? current : ids.flatMap((id) => imageRegistry.current.get(id) ?? [])
            )
            const key = latest.current.draftKey
            if (key !== undefined) {
              if (text.trim().length > 0) composerDrafts.set(key, text)
              else composerDrafts.delete(key)
            }
            latest.current.onChange?.(text)
          })
        ]
      })
    })
    viewRef.current = view
    const draft = initial.draftKey === undefined ? undefined : composerDrafts.get(initial.draftKey)
    if (draft !== undefined) replaceDoc(view, draft)
    const unregister = registerComposer(view.contentDOM, {
      submit,
      dictate: () => dictateRef.current(),
      cancelDictation: () => cancelDictationRef.current(),
      insert: (text) => {
        insertAtCursor(view, text)
        view.focus()
      },
      insertDictated: (text) => onceComposed(() => view.dispatch(insertDictated(view.state, text)))
    })
    if (initial.autoFocus) view.focus()
    return () => {
      unregister()
      view.destroy()
      viewRef.current = null
      composing.flush(false)
    }
    // Every dependency is stable, so the view is created once; props reach it through `latest` and the compartments.
  }, [getFiles, submit, recallOlder, recallNewer, composing, onceComposed])

  useEffect(() => {
    if (isHidden && isMicrophoneOn) dictateRef.current()
  }, [isHidden, isMicrophoneOn])

  // Leaving ends the dictation: its last words go into the draft, or into a notice when there is none.
  useEffect(
    () => () => {
      dictationRef.current?.abandonFinish()
      dictationRef.current?.stop()
    },
    [draftKey]
  )

  const shownDraftKey = useRef(draftKey)
  useEffect(() => {
    const view = viewRef.current
    if (!view || shownDraftKey.current === draftKey) return
    shownDraftKey.current = draftKey
    replaceDoc(view, draftKey === undefined ? '' : (composerDrafts.get(draftKey) ?? ''))
    view.dispatch(endDictation())
  }, [draftKey])

  useEffect(() => {
    const view = viewRef.current
    return view && draftKey !== undefined ? showDraft(draftKey, view) : undefined
  }, [draftKey])

  useEffect(() => {
    viewRef.current?.dispatch({ effects: placeholderCompartment.current.reconfigure(placeholderText(placeholder)) })
  }, [placeholder])

  useEffect(() => {
    viewRef.current?.dispatch({ effects: labelCompartment.current.reconfigure(composerAttributes(messageLabel)) })
  }, [messageLabel])

  useEffect(() => {
    if (viewRef.current) closeSuggestions(viewRef.current)
  }, [draftKey, isRunning, isDictating, isFinishing, isHidden])

  const commandKey = (commands ?? []).map(commandName).join('\n')
  useEffect(() => {
    const names = new Set(commandKey ? commandKey.split('\n') : [])
    viewRef.current?.dispatch({ effects: namesCompartment.current.reconfigure(skillNames.of(names)) })
  }, [commandKey])

  // The window's native drag and drop gives file paths, which HTML drop events do not. Each composer hit-tests its
  // pane's drop zone; pane zones never overlap, so only one composer takes a drop.
  useEffect(() => {
    const isOver = (position: PhysicalPosition) => {
      const card = cardRef.current
      if (!card) return false
      // A modal's drop zone lies over the panes' zones, so the composers behind it sit the drop out.
      const modal = document.querySelector('[data-drop-zone="modal"]')
      if (modal && !modal.contains(card)) return false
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
            if (isOver(payload.position)) void addPathsRef.current(payload.paths, viewRef.current?.hasFocus === true)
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
      setText: (text, nextImages = []) => {
        const view = viewRef.current
        setAttached([])
        registerImages(nextImages)
        if (view) {
          replaceDoc(
            view,
            imagesToTokens(
              text,
              nextImages.map((image) => image.id)
            )
          )
        }
        view?.focus()
      },
      insertText: (text) => {
        const view = viewRef.current
        if (!view) return
        insertAtCursor(view, text)
        view.focus()
      },
      clear: () => clear(),
      submit: (isOtherWay) => void submit(isOtherWay),
      attach: (kind) => void pickRef.current(kind)
    }),
    [clear, submit, setAttached, registerImages]
  )

  const addFiles = async (files: Array<File>) => {
    if (files.length === 0) return
    try {
      const { images: added, rejected } = await readImageFiles(files)
      if (rejected.length > 0) {
        const names = rejected.join(', ')
        toast.error(t`Only images can be attached: ${names}`)
      }
      addImages(added, true)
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

  const handleRemoveImage = (id: string) => {
    const view = viewRef.current
    if (!view) return
    removeImageTokens(view, id)
    view.focus()
  }

  const handlePickLanguage = (token: string) => {
    const view = viewRef.current
    if (view && languagePick) setFenceLanguage(view, languagePick.from, token)
    setLanguagePick(null)
    view?.focus()
  }

  const handleCardMouseDown = (event: React.MouseEvent) => {
    if (event.target !== event.currentTarget) return
    event.preventDefault()
    viewRef.current?.focus()
  }

  const canSend = hasText || images.length > 0 || isDictating
  const showStop = isRunning && !canSend

  return (
    <div
      ref={cardRef}
      onPasteCapture={handlePasteCapture}
      onMouseDown={handleCardMouseDown}
      className={cn(
        'relative flex cursor-text flex-col rounded transition-colors',
        isDragging && 'bg-raise outline-1 outline-ring outline-dashed',
        className
      )}
    >
      <div role='status' className='sr-only'>
        {isThinking && <Trans>Thinking of a prompt…</Trans>}
      </div>
      {dictation && <DictationNotice />}
      {images.length > 0 && (
        <ImageThumbnails images={images} className='pt-2.5 pl-5' onOpen={setViewerIndex} onRemove={handleRemoveImage} />
      )}
      <div onMouseDown={handleCardMouseDown} className='flex items-start gap-2 py-2'>
        <span aria-hidden className='pt-[3px] font-mono text-[15px] leading-[22.4px] text-muted-foreground'>
          ›
        </span>
        <div ref={hostRef} onMouseDown={handleCardMouseDown} className='min-w-0 flex-1 py-[3px] select-text' />
        <div className={cn('flex shrink-0 items-center gap-1', !hasActions && 'hidden')}>
          <DropdownMenu>
            <IconTooltip label={t`Attach files or a folder`} side='top'>
              <DropdownMenuTrigger asChild>
                <Button
                  type='button'
                  variant='ghost'
                  size='icon-sm'
                  aria-label={t`Attach`}
                  onPointerDown={() => {
                    pickerFocused.current = viewRef.current?.hasFocus === true
                  }}
                  className='text-muted-foreground hover:text-foreground'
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
          {modelSlot}
          {dictation && (
            <DictationButton
              state={dictation.state}
              progress={dictation.progress}
              onClick={handleDictate}
              onCancel={handleCancelDictation}
              isFinishing={isFinishing}
            />
          )}
          {showStop ? (
            <IconTooltip label={t`Stop`} command='thread.stop' side='top'>
              <Button type='button' size='icon-sm' aria-label={t`Stop`} onClick={onStop}>
                <SquareIcon className='size-3 fill-current' />
              </Button>
            </IconTooltip>
          ) : (
            <IconTooltip
              label={isFinishing ? t`Sending after the last words…` : isRunning && !sendsNow ? t`Queue` : t`Send`}
              command={sendWith === 'modEnter' ? 'thread.send' : undefined}
              combo={sendWith === 'enter' ? ENTER : undefined}
              side='top'
            >
              {/* A disabled button fires no pointer events, so the wrapper keeps the tooltip working. */}
              <span className='inline-flex'>
                <Button
                  type='button'
                  size='icon-sm'
                  aria-label={isRunning && !sendsNow ? t`Queue message` : t`Send`}
                  aria-busy={isFinishing}
                  disabled={!canSend || isFinishing}
                  onClick={() => submit()}
                >
                  {isFinishing ? <Spinner /> : <ArrowUpIcon />}
                </Button>
              </span>
            </IconTooltip>
          )}
        </div>
      </div>
      <ImageViewer
        images={images}
        index={viewerIndex}
        onIndexChange={setViewerIndex}
        onClose={() => setViewerIndex(null)}
      />
      {languagePick ? (
        <LanguagePicker
          key={languagePick.from}
          anchor={languagePick.anchor}
          value={languagePick.value}
          onPick={handlePickLanguage}
          onClose={() => setLanguagePick(null)}
        />
      ) : null}
    </div>
  )
}
