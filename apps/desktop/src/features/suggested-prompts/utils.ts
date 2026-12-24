import { jobOfThread } from '@/features/jobs/store'
import { useSettings } from '@/features/settings/store'
import { useWorkspace } from '@/features/workspace/store'
import type { Thread, UserItem } from '@/features/workspace/types'
import { ipc } from '@/lib/ipc'
import type { NextPromptGuess } from '@/lib/ipc'
import { cleaned, isJson, sameKey } from './plain-text'
import { textsInReply } from './reply-texts'
import type { OfferedPrompts, PromptOffer } from './types'

const MAX_PROMPTS = 5
const MAX_GUESS_CHARS = 1000

// Belongs to the turn of `promptId`; `text` is null when the agent had nothing to offer for it.
type Guess = { promptId: string; text: string | null }

const guesses = new Map<string, Guess>()

// The open menu of a thread, which Claude's guess may still reach.
const waiting = new Map<string, (guess: string) => void>()

export const forgetGuess = (threadId: string) => {
  guesses.delete(threadId)
}

const findThread = (threadId: string) => useWorkspace.getState().threads.find((thread) => thread.id === threadId)

// A thread that Mood Code, a bot or another agent prompts has nobody at its composer to offer a prompt to.
export const getsSuggestedPrompts = (thread: Thread) =>
  useSettings.getState().suggestPrompts &&
  [thread.environmentId, thread.runsOn, thread.bot, thread.helper, thread.asks, thread.schedule, thread.parent].every(
    (mark) => mark === undefined
  ) &&
  jobOfThread(thread.id) === null

const finishedTurn = ({ items, turnStartedAt }: Pick<Thread, 'items' | 'turnStartedAt'>) => {
  if (turnStartedAt !== null) return null
  const at = items.findLastIndex((item) => item.kind === 'user')
  const prompt = items[at]
  if (prompt?.kind !== 'user' || prompt.turn?.status !== 'done') return null
  const reply = items.slice(at + 1).findLast((item) => item.kind === 'assistant')
  return { prompt, reply: reply?.kind === 'assistant' ? reply.text : '' }
}

export const cleanGuess = (guess: string, lastPrompt: string) => {
  const text = cleaned(guess)
  if (text === '' || text.length > MAX_GUESS_CHARS || isJson(text.replace(/^```\w*\s*/, ''))) return null
  return sameKey(text) === sameKey(lastPrompt) ? null : text
}

export const promptsToOffer = (guess: string | null, texts: ReadonlyArray<string>) => {
  const seen = new Set<string>()
  return [...(guess === null ? [] : [guess]), ...texts]
    .filter((text) => {
      const key = sameKey(text)
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
    .slice(0, MAX_PROMPTS)
}

// Dropped when the thread has moved on: the next prompt was already sent, or this turn did not end well.
export const noteGuess = (threadId: string, guess: string) => {
  const thread = findThread(threadId)
  const turn = thread && getsSuggestedPrompts(thread) ? finishedTurn(thread) : null
  if (!turn) return
  const text = cleanGuess(guess, turn.prompt.text)
  guesses.set(threadId, { promptId: turn.prompt.id, text })
  if (text !== null) waiting.get(threadId)?.(text)
}

const askForGuess = (
  threadId: string,
  prompt: UserItem,
  messageId: string,
  onAnswer: (guess: string | null) => void
) => {
  let isStopped = false
  const settle = (answer: NextPromptGuess) => {
    if (isStopped) return
    isStopped = true
    const text = answer.kind === 'text' ? cleanGuess(answer.text, prompt.text) : null
    const thread = findThread(threadId)
    // One that was stopped says nothing about the turn, so the next Tab asks again.
    if (answer.kind === 'stopped' || !thread || finishedTurn(thread)?.prompt.id !== prompt.id) return onAnswer(null)
    // A failure is kept too, so a CLI that cannot guess is not asked again for the same turn.
    guesses.set(threadId, { promptId: prompt.id, text })
    onAnswer(text)
  }
  ipc.sessionGuessNextPrompt(threadId, messageId).then(settle, (error: unknown) => {
    console.error('Could not guess the next prompt', error)
    settle({ kind: 'nothing' })
  })
  return () => {
    if (isStopped) return
    isStopped = true
    ipc.sessionStopGuess(threadId).catch((error: unknown) => console.error('Could not stop the guess', error))
  }
}

// `isOpen`: the thread's CLI session runs, which Codex needs to be asked for its guess.
export const offerPrompts = (
  threadId: string,
  isOpen: boolean,
  onChange: (offer: PromptOffer) => void
): OfferedPrompts | null => {
  const thread = findThread(threadId)
  const turn = thread && getsSuggestedPrompts(thread) ? finishedTurn(thread) : null
  if (!thread || !turn) return null
  const texts = textsInReply(turn.reply)
  const known = guesses.get(threadId)
  const guess = known?.promptId === turn.prompt.id ? known : null
  const { messageId } = turn.prompt
  const prompts = promptsToOffer(guess?.text ?? null, texts)
  if (guess === null && isOpen && thread.agent === 'codex' && messageId !== null) {
    const stop = askForGuess(threadId, turn.prompt, messageId, (text) =>
      onChange({ prompts: promptsToOffer(text, texts), isThinking: false })
    )
    return { prompts, isThinking: true, stop }
  }
  if (prompts.length === 0) return null
  const add = (text: string) => onChange({ prompts: promptsToOffer(text, texts), isThinking: false })
  if (guess === null) waiting.set(threadId, add)
  const stop = () => {
    if (waiting.get(threadId) === add) waiting.delete(threadId)
  }
  return { prompts, isThinking: false, stop }
}
