import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import type { HubAgentId } from '@/lib/ipc'
import { FileTextIcon, RefreshCwIcon, Settings2Icon, SquareTerminalIcon, ZapIcon } from 'lucide-react'

export const SECTIONS = [
  { id: 'overview', label: msg`Overview`, icon: RefreshCwIcon },
  { id: 'skills', label: msg`Skills`, icon: ZapIcon },
  { id: 'instructions', label: msg`Instructions`, icon: FileTextIcon },
  { id: 'hooks', label: msg`Hooks`, icon: SquareTerminalIcon },
  { id: 'configs', label: msg`Configs & MCPs`, icon: Settings2Icon }
] as const

export const INSTRUCTION_FILTERS = [
  { id: 'all', label: msg`All` },
  { id: 'global', label: msg`Global` },
  { id: 'projects', label: msg`Projects` }
] as const

export const HOOK_VIEWS = [
  { id: 'form', label: msg`Form` },
  { id: 'json', label: msg`JSON` }
] as const

// The events each agent's hooks file accepts; Add hook offers only these.
export const HOOK_EVENTS: Partial<Record<HubAgentId, ReadonlyArray<string>>> = {
  claude: [
    'PreToolUse',
    'PostToolUse',
    'PostToolUseFailure',
    'UserPromptSubmit',
    'Stop',
    'SubagentStart',
    'SubagentStop',
    'SessionStart',
    'SessionEnd',
    'Notification',
    'PreCompact',
    'PermissionRequest'
  ],
  codex: [
    'SessionStart',
    'UserPromptSubmit',
    'PreToolUse',
    'PermissionRequest',
    'PostToolUse',
    'SubagentStart',
    'SubagentStop',
    'Stop'
  ],
  cursor: [
    'beforeSubmitPrompt',
    'beforeShellExecution',
    'beforeMCPExecution',
    'beforeReadFile',
    'afterFileEdit',
    'preToolUse',
    'postToolUse',
    'postToolUseFailure',
    'afterAgentResponse',
    'stop'
  ],
  copilot: [
    'sessionStart',
    'sessionEnd',
    'userPromptSubmitted',
    'preToolUse',
    'postToolUse',
    'errorOccurred',
    'agentStop'
  ],
  antigravity: ['SessionStart', 'PreToolUse', 'PostToolUse', 'PreInvocation', 'PostInvocation', 'Stop']
}

const BEFORE_TOOL = msg`Before each tool call`
const AFTER_TOOL = msg`After each tool call`
const PROMPT = msg`Before your prompt is sent`
const TURN_END = msg`When a turn ends`
const CHAT_START = msg`When a chat starts`
const CHAT_END = msg`When a chat ends`

export const EVENT_MEANINGS: Record<string, MessageDescriptor> = {
  PreToolUse: BEFORE_TOOL,
  preToolUse: BEFORE_TOOL,
  PostToolUse: AFTER_TOOL,
  postToolUse: AFTER_TOOL,
  PostToolUseFailure: msg`After a tool call fails`,
  postToolUseFailure: msg`After a tool call fails`,
  UserPromptSubmit: PROMPT,
  beforeSubmitPrompt: PROMPT,
  userPromptSubmitted: PROMPT,
  Stop: TURN_END,
  stop: TURN_END,
  agentStop: TURN_END,
  SessionStart: CHAT_START,
  sessionStart: CHAT_START,
  SessionEnd: CHAT_END,
  sessionEnd: CHAT_END,
  SubagentStart: msg`When a subagent starts`,
  SubagentStop: msg`When a subagent ends`,
  Notification: msg`When the agent notifies you`,
  PreCompact: msg`Before the chat is compacted`,
  PermissionRequest: msg`When the agent asks for permission`,
  beforeShellExecution: msg`Before a shell command runs`,
  beforeMCPExecution: msg`Before an MCP tool runs`,
  beforeReadFile: msg`Before a file is read`,
  afterFileEdit: msg`After a file is edited`,
  afterAgentResponse: msg`After the agent answers`,
  errorOccurred: msg`When an error occurs`,
  PreInvocation: msg`Before the model is called`,
  PostInvocation: msg`After the model answers`
}

export const SKILL_TEMPLATE_HINT = 'release-notes'
