import type { PromptActions, RewoundPrompt, ThreadActions } from '@mood-code/protocol'

import type { Draft } from '@/stores/drafts'

export type PromptOption = 'rewind' | 'rewindFiles' | 'files' | 'fork'

// The thread and the prompt both have to allow it, and nothing goes back while a turn runs.
export function promptOptions(
  thread: ThreadActions | undefined,
  prompt: PromptActions | undefined,
  running: boolean
): PromptOption[] {
  if (!thread || !prompt) return []
  const options: PromptOption[] = []
  if (!running && thread.rewind === 'chat' && prompt.rewind) {
    options.push('rewind')
    if (prompt.restoreFiles) options.push('rewindFiles')
  }
  if (!running && thread.rewind === 'filesOnly' && prompt.restoreFiles) options.push('files')
  if (thread.forkFromPrompt && prompt.fork) options.push('fork')
  return options
}

// What was already typed stays, after the prompt that came back.
export function rewoundDraft(prompt: RewoundPrompt, current: Draft): Draft {
  const images = prompt.images.map((image) => ({
    ...image,
    uri: `data:${image.mediaType};base64,${image.dataBase64}`
  }))
  return {
    text: current.text.trim() === '' ? prompt.text : `${prompt.text}\n\n${current.text}`,
    images: [...images, ...current.images]
  }
}
