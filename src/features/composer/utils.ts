import type { Completion, CompletionContext, CompletionResult, CompletionSource } from '@codemirror/autocomplete'
import { HighlightStyle, syntaxTree } from '@codemirror/language'
import { Annotation, type EditorState } from '@codemirror/state'
import { Decoration, EditorView, MatchDecorator, ViewPlugin, type ViewUpdate } from '@codemirror/view'
import { tags } from '@lezer/highlight'
import { useCallback, useEffect, useRef, useState } from 'react'

import type { ComposerCommand, ComposerImage } from './types'

export const WHISPER_SAMPLE_RATE = 16_000

export const recallAnnotation = Annotation.define<boolean>()

export const composerHighlight = HighlightStyle.define([
  { tag: tags.heading, color: 'var(--primary)', fontWeight: '600' },
  { tag: tags.strong, color: 'var(--primary)', fontWeight: '600' },
  { tag: tags.emphasis, fontStyle: 'italic' },
  { tag: tags.strikethrough, textDecoration: 'line-through', color: 'var(--muted-foreground)' },
  { tag: tags.monospace, color: 'var(--code-string)', fontFamily: 'var(--font-mono)', fontSize: '0.9em' },
  { tag: tags.link, color: 'var(--code-function)' },
  { tag: tags.url, color: 'var(--code-support)' },
  { tag: tags.quote, color: 'var(--muted-foreground)', fontStyle: 'italic' },
  { tag: [tags.processingInstruction, tags.contentSeparator], color: 'var(--muted-foreground)' },
  { tag: [tags.comment, tags.lineComment, tags.blockComment], color: 'var(--code-comment)', fontStyle: 'italic' },
  {
    tag: [tags.keyword, tags.controlKeyword, tags.moduleKeyword, tags.definitionKeyword],
    color: 'var(--code-keyword)'
  },
  { tag: [tags.string, tags.special(tags.string)], color: 'var(--code-string)' },
  { tag: [tags.number, tags.bool, tags.null, tags.atom], color: 'var(--code-number)' },
  { tag: [tags.function(tags.variableName), tags.function(tags.propertyName)], color: 'var(--code-function)' },
  { tag: [tags.typeName, tags.className, tags.namespace], color: 'var(--code-type)' },
  { tag: [tags.propertyName, tags.tagName], color: 'var(--code-variable)' },
  { tag: tags.attributeName, color: 'var(--code-attribute)' }
])

export const composerTheme = EditorView.theme(
  {
    '&': { maxHeight: '40vh', backgroundColor: 'transparent', color: 'var(--foreground)', fontSize: '14px' },
    '&.cm-focused': { outline: 'none' },
    '.cm-scroller': { overflow: 'auto', fontFamily: 'var(--font-sans)', lineHeight: '1.6' },
    '.cm-content': { minHeight: '3.2em', padding: '0', caretColor: 'var(--code-cursor)', userSelect: 'text' },
    '.cm-line': { padding: '0' },
    '.cm-placeholder': { color: 'var(--muted-foreground)' },
    '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--code-cursor)', borderLeftWidth: '2px' },
    '.cm-selectionBackground, &.cm-focused .cm-selectionBackground, ::selection': {
      backgroundColor: 'var(--code-selection) !important'
    },
    '.cm-mention': { color: 'var(--code-function)' },
    '.cm-tooltip': {
      backgroundColor: 'var(--popover)',
      color: 'var(--popover-foreground)',
      border: '1px solid var(--border)',
      borderRadius: '8px',
      boxShadow: '0 8px 24px rgb(0 0 0 / 0.35)',
      overflow: 'hidden'
    },
    '.cm-tooltip.cm-tooltip-autocomplete > ul': {
      minWidth: '20rem',
      maxWidth: '34rem',
      maxHeight: '18rem',
      padding: '4px',
      fontFamily: 'var(--font-sans)',
      fontSize: '13px'
    },
    '.cm-tooltip.cm-tooltip-autocomplete > ul > li': {
      display: 'flex',
      alignItems: 'baseline',
      gap: '8px',
      padding: '4px 8px',
      borderRadius: '5px',
      lineHeight: '1.5'
    },
    '.cm-tooltip-autocomplete ul li[aria-selected]': {
      backgroundColor: 'var(--accent)',
      color: 'var(--accent-foreground)'
    },
    '.cm-completionLabel': { whiteSpace: 'nowrap' },
    '.cm-completionMatchedText': { textDecoration: 'none', color: 'var(--code-function)' },
    '.cm-completionDetail': { marginLeft: '0', fontStyle: 'normal', color: 'var(--muted-foreground)' },
    '.cm-completionDescription': {
      marginLeft: 'auto',
      paddingLeft: '12px',
      overflow: 'hidden',
      textOverflow: 'ellipsis',
      whiteSpace: 'nowrap',
      color: 'var(--muted-foreground)'
    }
  },
  { dark: true }
)

// Lookbehind keeps the preceding space out of the decorated range.
const mentionDecorator = new MatchDecorator({
  regexp: /(?<=^|\s)@[^\s@]+/g,
  decoration: Decoration.mark({ class: 'cm-mention' })
})

export const mentionHighlight = ViewPlugin.define(
  (view) => ({
    decorations: mentionDecorator.createDeco(view),
    update(update: ViewUpdate) {
      this.decorations = mentionDecorator.updateDeco(update, this.decorations)
    }
  }),
  { decorations: (plugin) => plugin.decorations }
)

type CommandCompletion = Completion & { description?: string }

export const renderCompletionDescription = (completion: CommandCompletion) => {
  if (!completion.description) return null
  const span = document.createElement('span')
  span.className = 'cm-completionDescription'
  span.textContent = completion.description
  return span
}

export const commandSource =
  (getCommands: () => Array<ComposerCommand>): CompletionSource =>
  (context: CompletionContext): CompletionResult | null => {
    const before = context.state.sliceDoc(0, context.pos)
    if (!/^\/[\w:.-]*$/.test(before)) return null
    const options = getCommands().map((command): CommandCompletion => {
      const name = command.name.replace(/^\//, '')
      return {
        label: `/${name}`,
        detail: command.argumentHint,
        description: command.description,
        apply: `/${name} `
      }
    })
    return options.length ? { from: 0, options, validFor: /^\/[\w:.-]*$/ } : null
  }

export const mentionSource =
  (getFiles: () => Promise<Array<string>>): CompletionSource =>
  async (context: CompletionContext): Promise<CompletionResult | null> => {
    const match = context.matchBefore(/(?:^|\s)@[^\s@]*$/)
    if (!match) return null
    const from = match.from + match.text.indexOf('@') + 1
    const files = await getFiles()
    if (!files.length) return null
    return {
      from,
      options: files.map((path) => ({ label: path, apply: `${path} ` })),
      validFor: /^[^\s@]*$/
    }
  }

export const isInsideCodeBlock = (state: EditorState) => {
  const pos = state.selection.main.head
  const start = syntaxTree(state).resolveInner(pos, -1)
  for (let node: typeof start | null = start; node; node = node.parent) {
    if (node.name !== 'FencedCode') continue
    const line = state.doc.lineAt(pos)
    const isClosingFence = node.to === line.to && line.from > node.from && /^\s*(```|~~~)/.test(line.text)
    return !isClosingFence
  }
  return false
}

export const replaceDoc = (view: EditorView, text: string, isRecall = false) => {
  view.dispatch({
    changes: { from: 0, to: view.state.doc.length, insert: text },
    selection: { anchor: text.length },
    annotations: isRecall ? recallAnnotation.of(true) : [],
    scrollIntoView: true
  })
}

export const insertAtCursor = (view: EditorView, text: string) => {
  const { from, to } = view.state.selection.main
  const before = view.state.sliceDoc(Math.max(0, from - 1), from)
  const insert = before && !/\s/.test(before) ? ` ${text}` : text
  view.dispatch({
    changes: { from, to, insert },
    selection: { anchor: from + insert.length },
    scrollIntoView: true,
    userEvent: 'input'
  })
}

const readAsBase64 = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '')
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(file)
  })

export const readImageFiles = async (files: Array<File>) => {
  const accepted = files.filter((file) => file.type.startsWith('image/'))
  const rejected = files.filter((file) => !file.type.startsWith('image/')).map((file) => file.name || 'file')
  const images = await Promise.all(
    accepted.map(async (file): Promise<ComposerImage> => {
      const dataBase64 = await readAsBase64(file)
      return {
        id: crypto.randomUUID(),
        name: file.name || 'pasted image',
        mediaType: file.type,
        dataBase64,
        previewUrl: `data:${file.type};base64,${dataBase64}`
      }
    })
  )
  return { images, rejected }
}

export const hasDraggedFiles = (event: { dataTransfer: DataTransfer | null }) =>
  event.dataTransfer?.types.includes('Files') ?? false

const toWhisperPcm = async (encoded: ArrayBuffer) => {
  if (encoded.byteLength === 0) return new Float32Array(0)
  const context = new AudioContext()
  try {
    const decoded = await context.decodeAudioData(encoded)
    const length = Math.ceil(decoded.duration * WHISPER_SAMPLE_RATE)
    if (length === 0) return new Float32Array(0)
    // A one-channel destination makes the renderer down-mix stereo input to mono.
    const offline = new OfflineAudioContext(1, length, WHISPER_SAMPLE_RATE)
    const source = offline.createBufferSource()
    source.buffer = decoded
    source.connect(offline.destination)
    source.start()
    const rendered = await offline.startRendering()
    return rendered.getChannelData(0)
  } finally {
    void context.close()
  }
}

type Recording = { recorder: MediaRecorder; stream: MediaStream; chunks: Array<Blob> }

const stopStream = (stream: MediaStream) => {
  for (const track of stream.getTracks()) track.stop()
}

export const useMicrophoneCapture = () => {
  const recording = useRef<Recording | null>(null)
  const [isRecording, setIsRecording] = useState(false)

  useEffect(
    () => () => {
      const current = recording.current
      if (!current) return
      recording.current = null
      if (current.recorder.state !== 'inactive') current.recorder.stop()
      stopStream(current.stream)
    },
    []
  )

  const start = useCallback(async () => {
    if (recording.current) return
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true }
    })
    const recorder = new MediaRecorder(stream)
    const chunks: Array<Blob> = []
    recorder.ondataavailable = (event) => {
      if (event.data.size > 0) chunks.push(event.data)
    }
    recorder.start()
    recording.current = { recorder, stream, chunks }
    setIsRecording(true)
  }, [])

  const stop = useCallback(async () => {
    const current = recording.current
    if (!current) return new Float32Array(0)
    recording.current = null
    const stopped = new Promise<void>((resolve) => {
      current.recorder.addEventListener('stop', () => resolve(), { once: true })
    })
    current.recorder.stop()
    await stopped
    stopStream(current.stream)
    setIsRecording(false)
    const blob = new Blob(current.chunks, { type: current.recorder.mimeType })
    return toWhisperPcm(await blob.arrayBuffer())
  }, [])

  const cancel = useCallback(() => {
    const current = recording.current
    if (!current) return
    recording.current = null
    if (current.recorder.state !== 'inactive') current.recorder.stop()
    stopStream(current.stream)
    setIsRecording(false)
  }, [])

  return { isRecording, start, stop, cancel }
}

// Each mounted composer's submit, by its input element, so the shortcut registry can send from whichever is focused.
const submitters = new WeakMap<Element, () => void>()

export const registerComposerSubmit = (input: Element, submit: () => void) => {
  submitters.set(input, submit)
  return () => {
    submitters.delete(input)
  }
}

export const submitComposerAt = (target: Element | null) => {
  const input = target?.closest('[data-composer-input]') ?? document.querySelector('[data-composer-input]')
  const submit = input ? submitters.get(input) : undefined
  submit?.()
}
