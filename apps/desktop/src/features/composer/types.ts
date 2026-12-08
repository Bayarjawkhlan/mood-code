import type { ReactNode, Ref } from 'react'
import type { Label } from '@/lib/i18n'

export type ComposerImage = {
  id: string
  name: string
  mediaType: string
  dataBase64: string
  previewUrl: string
}

// A file or folder that goes into the prompt as an `@path` mention.
export type ComposerAttachment = {
  path: string
  name: string
  isDir: boolean
  size: number
}

export type ComposerCommand = {
  name: string
  description?: Label
  argumentHint?: string
}

export type ComposerSnippet = {
  name: string
  preview: string
  // Called when picked, so placeholders take the editor's state at that moment.
  resolve: () => string
}

export type ComposerSubmission = {
  text: string
  images: Array<ComposerImage>
  attachments: Array<ComposerAttachment>
}

export type DictationState = 'idle' | 'downloading' | 'recording' | 'transcribing'

export type ComposerHandle = {
  focus: () => void
  setText: (text: string, images?: Array<ComposerImage>) => void
  insertText: (text: string) => void
  clear: () => void
}

export type ComposerProps = {
  ref?: Ref<ComposerHandle>
  placeholder?: string
  autoFocus?: boolean
  isRunning?: boolean
  history?: Array<string>
  commands?: Array<ComposerCommand>
  snippets?: Array<ComposerSnippet>
  modelSlot?: ReactNode
  dictationState?: DictationState
  dictationProgress?: number
  className?: string
  onSubmit: (submission: ComposerSubmission) => boolean | void
  onStop?: () => void
  onChange?: (text: string) => void
  onSaveAsPrompt?: (text: string) => void
  listFiles?: () => Promise<Array<string>>
  onDictateStart?: () => Promise<void>
  onDictateStop?: () => Promise<string>
}
