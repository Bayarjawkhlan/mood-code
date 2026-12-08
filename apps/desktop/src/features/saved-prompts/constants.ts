import { msg } from '@lingui/core/macro'
import { MessageSquareTextIcon, SquareTerminalIcon } from 'lucide-react'

export const SAVED_PROMPT_KINDS = [
  { id: 'prompt', label: msg`Prompt`, icon: MessageSquareTextIcon },
  { id: 'command', label: msg`Terminal command`, icon: SquareTerminalIcon }
] as const

export const PLACEHOLDERS = ['selection', 'file'] as const

export const SAVED_PROMPT_COMMANDS = { prompt: 'savedPrompts.runPrompt', command: 'savedPrompts.runCommand' } as const
