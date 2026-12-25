import { MAX_THREAD_TITLE_CHARS } from '@mood-code/protocol'
import type { CommandOf, Outcome, PromptImage, RewoundPrompt } from '@mood-code/protocol'
import { actionsOf, rewindBlockedReason } from '@/features/threads/actions'
import type { Refused } from '@/features/threads/utils'
import { isRunning, makeFork, restoreThreadFiles, revertBlockedReason, rewindThread } from '@/features/threads/utils'
import type { Thread, UserItem } from '@/features/workspace/types'
import { cleanTitle, renameThread, setThreadPinned } from '@/features/workspace/utils'
import { clipBytes } from './clip'
import { REWOUND_IMAGES_MAX_BYTES, REWOUND_TEXT_MAX_BYTES } from './constants'
import { failure, localThread, noThread, ok } from './lookup'

const refusal = ({ title, detail }: Refused) =>
  failure('invalidState', detail === undefined ? title : `${title}: ${detail}`)

// Whole images only, first come first kept.
const imagesThatFit = (images: ReadonlyArray<PromptImage>) => {
  let left = REWOUND_IMAGES_MAX_BYTES
  return images.filter((image) => {
    if (image.dataBase64.length > left) return false
    left -= image.dataBase64.length
    return true
  })
}

const toRewoundPrompt = ({ text, images }: Pick<UserItem, 'text' | 'images'>): RewoundPrompt => {
  const clipped = clipBytes(text, REWOUND_TEXT_MAX_BYTES)
  const sent = imagesThatFit(images)
  return {
    text: clipped.text,
    ...(clipped.truncated && { textTruncated: true }),
    images: sent,
    imagesOmitted: images.length - sent.length
  }
}

const rename = (thread: Thread, title: string) => {
  if (!actionsOf(thread).rename) return failure('invalidState', 'This chat keeps its name.')
  const clean = cleanTitle(title)
  if (clean === '') return failure('badRequest', 'A thread needs a title.')
  if (clean.length > MAX_THREAD_TITLE_CHARS) {
    return failure('badRequest', `A title has at most ${MAX_THREAD_TITLE_CHARS} characters.`)
  }
  renameThread(thread.id, clean)
  return ok({ type: 'renameThread', title: clean })
}

const pin = (thread: Thread, pinned: boolean) => {
  if (!actionsOf(thread).pin) return failure('invalidState', 'This thread is not in the thread list.')
  setThreadPinned(thread.id, pinned)
  return ok({ type: 'pinThread' })
}

const fork = async (thread: Thread, itemId: string | null) => {
  const actions = actionsOf(thread)
  if (itemId === null ? !actions.fork : !actions.forkFromPrompt) {
    return failure('invalidState', 'This thread cannot be forked there.')
  }
  if (itemId !== null && !thread.items.some((item) => item.id === itemId)) {
    return failure('notFound', 'That message is no longer in the chat.')
  }
  const made = await makeFork(thread.id, itemId)
  return made.ok ? ok({ type: 'forkThread', threadId: made.forkId }) : refusal(made)
}

const rewind = async (thread: Thread, { itemId, restoreFiles }: CommandOf<'rewindThread'>): Promise<Outcome> => {
  const mode = actionsOf(thread).rewind
  if (mode === 'none') return failure('invalidState', 'A thread that runs on another computer cannot be rewound.')
  if (isRunning(thread)) return failure('invalidState', 'Stop the current turn to rewind.')
  const item = thread.items.find(
    (candidate): candidate is UserItem => candidate.id === itemId && candidate.kind === 'user'
  )
  if (!item) return failure('notFound', 'That prompt is no longer in the chat.')
  const blocked = rewindBlockedReason(item, { canRewindChat: mode === 'chat' })
  if (blocked !== null) return failure('invalidState', blocked)
  const filesBlocked = restoreFiles ? revertBlockedReason(item.fileSnapshot) : null
  if (filesBlocked !== null) return failure('invalidState', filesBlocked)
  if (mode === 'filesOnly') {
    if (!restoreFiles) return failure('badRequest', 'This agent can only restore the files.')
    const restored = await restoreThreadFiles(thread.id, itemId)
    if (!restored.ok) return refusal(restored)
    return ok({ type: 'rewindThread', prompt: null, filesRestored: true, filesProblem: null })
  }
  const rewound = await rewindThread(thread.id, itemId, restoreFiles)
  if (!rewound.ok) return refusal(rewound)
  return ok({
    type: 'rewindThread',
    prompt: rewound.prompt && toRewoundPrompt(rewound.prompt),
    filesRestored: restoreFiles && rewound.filesProblem === null,
    filesProblem: rewound.filesProblem
  })
}

export const handleThreadAction = async (
  command: CommandOf<'renameThread' | 'pinThread' | 'forkThread' | 'rewindThread'>
): Promise<Outcome> => {
  const thread = localThread(command.threadId)
  if (!thread) return noThread(command.threadId)
  switch (command.type) {
    case 'renameThread':
      return rename(thread, command.title)
    case 'pinThread':
      return pin(thread, command.pinned)
    case 'forkThread':
      return fork(thread, command.itemId ?? null)
    case 'rewindThread':
      return rewind(thread, command)
  }
}
