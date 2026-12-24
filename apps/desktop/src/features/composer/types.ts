import type { ReactNode, Ref } from 'react'
import type { OfferPrompts } from '@/features/suggested-prompts/types'
import type { Dictation } from '@/features/voice/dictation'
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
  // Text that takes the command's place, read when it is picked; without it `/name` stays in the message.
  insert?: () => Promise<string>
}

export type ComposerSubmission = {
  text: string
  images: Array<ComposerImage>
  attachments: Array<ComposerAttachment>
}

export type ComposerHandle = {
  focus: () => void
  setText: (text: string, images?: Array<ComposerImage>) => void
  insertText: (text: string) => void
  clear: () => void
  submit: (isOtherWay?: boolean) => void
  attach: (kind: AttachKind) => void
}

export type AttachKind = 'files' | 'folder'

export type ComposerProps = {
  ref?: Ref<ComposerHandle>
  placeholder?: string
  autoFocus?: boolean
  isRunning?: boolean
  // False leaves out attach, dictate and send, for a host that offers them itself.
  hasActions?: boolean
  history?: Array<string>
  // Unsent text is kept under this key and restored when a composer with the same key mounts.
  draftKey?: string
  commands?: Array<ComposerCommand>
  modelSlot?: ReactNode
  // Set while the host hides the composer; a running dictation stops and its text goes into the draft.
  isHidden?: boolean
  dictation?: Dictation
  offerPrompts?: OfferPrompts
  className?: string
  // `isOtherWay` while the agent works: ⌥Enter, which queues or sends right away, whichever Enter does not.
  // In the new thread dialog: the thread starts and the dialog's opener stays in view.
  onSubmit: (submission: ComposerSubmission, isOtherWay: boolean) => boolean | void
  // While the agent works, sending stops the turn instead of queueing.
  sendsNow?: boolean
  onStop?: () => void
  onChange?: (text: string) => void
  listFiles?: () => Promise<Array<string>>
}
