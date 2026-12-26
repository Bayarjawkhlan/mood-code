import type { ModelPick, ProviderView, QueuedPromptView, ThreadChoice } from '@mood-code/protocol'
import { create } from 'zustand'

export type ChoiceOptions = { providers: ProviderView[]; canChangeAccess: boolean }

type ComposerState = {
  // A thread is missing until the desktop answered, and stays missing when it does not have the feature.
  queues: Record<string, QueuedPromptView[]>
  suggestions: Record<string, string[]>
  choices: Record<string, ThreadChoice>
  options: Record<string, ChoiceOptions>
}

const NONE: string[] = []

const EMPTY: ComposerState = { queues: {}, suggestions: {}, choices: {}, options: {} }

export const useComposer = create<ComposerState>(() => EMPTY)

export function setQueue(threadId: string, queue: QueuedPromptView[]) {
  useComposer.setState((state) => ({ queues: { ...state.queues, [threadId]: queue } }))
}

export function setSuggestions(threadId: string, prompts: string[]) {
  useComposer.setState((state) => ({ suggestions: { ...state.suggestions, [threadId]: prompts } }))
}

export function setChoice(threadId: string, choice: ThreadChoice) {
  useComposer.setState((state) => ({ choices: { ...state.choices, [threadId]: choice } }))
}

export function setChoiceOptions(threadId: string, options: ChoiceOptions) {
  useComposer.setState((state) => ({ options: { ...state.options, [threadId]: options } }))
}

export function withModel(choice: ThreadChoice, { providerId, model, effort }: ModelPick): ThreadChoice {
  return { ...choice, providerId, model, effort }
}

export function useQueue(threadId: string) {
  return useComposer((state) => state.queues[threadId])
}

export function useSuggestions(threadId: string) {
  return useComposer((state) => state.suggestions[threadId] ?? NONE)
}

export function useChoice(threadId: string) {
  return useComposer((state) => state.choices[threadId])
}

export function useChoiceOptions(threadId: string) {
  return useComposer((state) => state.options[threadId])
}

export function resetComposer() {
  useComposer.setState(EMPTY)
}
