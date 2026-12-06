import {
  BellIcon,
  BotIcon,
  CodeXmlIcon,
  GaugeIcon,
  GitBranchIcon,
  KeyboardIcon,
  LockIcon,
  MicIcon,
  PaletteIcon,
  PencilIcon,
  ShieldCheckIcon,
  ShieldOffIcon,
  SquareTerminalIcon
} from 'lucide-react'

import type { SettingsSectionDef } from './types'

export const ACCESS_OPTIONS = [
  { id: 'supervised', label: 'Supervised', description: 'Ask before commands and file changes.', icon: LockIcon },
  {
    id: 'autoEdits',
    label: 'Auto-accept edits',
    description: 'Auto-approve edits, ask before other actions.',
    icon: PencilIcon
  },
  {
    id: 'auto',
    label: 'Auto',
    description: 'Supported providers approve routine actions; others still ask.',
    icon: ShieldCheckIcon
  },
  { id: 'full', label: 'Full access', description: 'Allow commands and edits without prompts.', icon: ShieldOffIcon }
] as const

// Access levels saved before the four levels existed.
export const LEGACY_ACCESS = { readOnly: 'supervised', edit: 'autoEdits', full: 'full' } as const

export const AGENT_OPTIONS = [
  { id: 'claude', label: 'Claude' },
  { id: 'codex', label: 'Codex' }
] as const

export const COMMIT_AGENT_OPTIONS = [{ id: 'default', label: 'Default agent' }, ...AGENT_OPTIONS] as const

// Mirrors CLAUDE_CHEAP_MODEL and CODEX_CHEAP_MODEL in src-tauri/src/git.rs.
export const CHEAPEST_MODEL = { claude: 'haiku', codex: 'gpt-6-luna' } as const

export const FONT_SIZES = [11, 12, 13, 14, 15, 16, 17, 18] as const

// Ids match the `[data-theme]` blocks that scripts/themes/generate.ts writes to src/styles/themes.css.
export const THEMES = [
  { id: 'theme', label: 'Theme' },
  { id: 'theme-flat', label: 'Theme Flat' },
  { id: 'theme-mix', label: 'Theme Mix' },
  { id: 'theme-darker', label: 'Theme Darker' }
] as const

// Languages Whisper transcribes well enough to offer; labels come from Intl.DisplayNames.
export const VOICE_LANGUAGE_CODES = [
  'ar', 'bg', 'ca', 'cs', 'da', 'de', 'el', 'en', 'es', 'et', 'fa', 'fi', 'fr', 'he', 'hi', 'hr', 'hu', 'id', 'it',
  'ja', 'kk', 'ko', 'lt', 'lv', 'mn', 'ms', 'nl', 'no', 'pl', 'pt', 'ro', 'ru', 'sk', 'sl', 'sr', 'sv', 'th', 'tr',
  'uk', 'ur', 'vi', 'zh'
] as const

export const SETTINGS_SECTIONS = [
  {
    id: 'general',
    label: 'General',
    group: null,
    icon: BellIcon,
    rows: [
      {
        field: 'notifySystem',
        title: 'System notification',
        description: 'Notify you when a session finishes, fails or needs your input while Mood Code is in the background.'
      },
      {
        field: 'notifyToast',
        title: 'In-app toast',
        description: 'Show a toast when a session you are not looking at finishes.'
      }
    ]
  },
  {
    id: 'appearance',
    label: 'Appearance',
    group: null,
    icon: PaletteIcon,
    rows: [
      {
        field: 'theme',
        title: 'Theme',
        description: 'Colours for the whole app: panels, editor, chat code and terminal. All four are dark.'
      }
    ],
    keywords: 'theme colours colors dark flat mix darker'
  },
  {
    id: 'editor',
    label: 'Editor',
    group: null,
    icon: CodeXmlIcon,
    rows: [
      { field: 'editorFontSize', title: 'Font size', description: 'Text size in the code editor, in pixels.' },
      {
        field: 'editorWordWrap',
        title: 'Word wrap',
        description: 'Wrap long lines at the panel edge instead of scrolling sideways.'
      },
      {
        field: 'formatOnSave',
        title: 'Format on save',
        description: "Format a file with the project's formatter, or Prettier, each time you save it."
      }
    ]
  },
  {
    id: 'agents',
    label: 'Agents',
    group: null,
    icon: BotIcon,
    rows: [
      { field: 'defaultAgent', title: 'Default agent', description: 'The agent a new session starts with.' },
      {
        field: 'access',
        title: 'Access level',
        description: 'How much a new session’s agent may do without asking. The composer changes it per session.'
      },
      {
        field: 'claudeModel',
        title: 'Claude model',
        description: 'Model name, such as opus. Leave empty for the Claude CLI’s default.'
      },
      {
        field: 'codexModel',
        title: 'Codex model',
        description: 'Model name. Leave empty for the Codex CLI’s default.'
      }
    ]
  },
  {
    id: 'accounts',
    label: 'Accounts & usage',
    group: null,
    icon: GaugeIcon,
    rows: [],
    component: 'accounts',
    keywords: 'account usage limits plan sign in claude codex session weekly'
  },
  {
    id: 'voice',
    label: 'Voice',
    group: null,
    icon: MicIcon,
    rows: [
      {
        field: 'voiceLanguage',
        title: 'Language',
        description: 'The language you dictate in. Detecting it works, but naming it is faster and more accurate.'
      }
    ],
    component: 'voice',
    keywords: 'dictation microphone whisper model download'
  },
  {
    id: 'sourceControl',
    label: 'Source control',
    group: null,
    icon: GitBranchIcon,
    rows: [
      {
        field: 'commitAgent',
        title: 'Commit message agent',
        description: 'Writes commit messages for ✨ and for Commit & push when the message box is empty.'
      },
      {
        field: 'commitModel',
        title: 'Commit message model',
        description: 'Cheapest is fast and low-cost. Pick Claude or Codex above to choose another model.'
      },
      {
        field: 'commitAskDefaultBranch',
        title: 'Ask before committing to the default branch',
        description:
          'Offers to check out a feature branch first when you commit on main or the remote’s default branch.'
      },
      {
        field: 'commitEditFirst',
        title: 'Always let me edit the commit message first',
        description: 'Commit & push opens the generated message for you to change before it commits.'
      },
      {
        field: 'commitStyleHint',
        title: 'Message style',
        description: 'Passed to the model that writes commit messages. Leave empty for conventional commits.'
      }
    ]
  },
  {
    id: 'terminal',
    label: 'Terminal',
    group: null,
    icon: SquareTerminalIcon,
    rows: [
      { field: 'terminalFontSize', title: 'Font size', description: 'Text size in the terminal, in pixels.' },
      {
        field: 'terminalShell',
        title: 'Shell',
        description:
          'Full path of the shell new terminals start, as listed in /etc/shells, such as /bin/zsh. Leave empty for your login shell.'
      },
      {
        field: 'terminalSuggestions',
        title: 'Command suggestions',
        description: 'While you type, show the last matching command you ran in this project in grey. → accepts it.'
      }
    ],
    component: 'terminal',
    keywords: 'history suggestions autosuggest clear commands zsh bash'
  },
  {
    id: 'keybindings',
    label: 'Keybindings',
    group: null,
    icon: KeyboardIcon,
    rows: [],
    component: 'keybindings',
    keywords: 'keyboard shortcuts keys hotkeys bindings command palette'
  }
] as const satisfies readonly SettingsSectionDef[]

// Mirrors MODEL_SIZE in src-tauri/src/voice.rs; the backend only reports a size once the file is on disk.
export const VOICE_MODEL_BYTES = 147_951_465
