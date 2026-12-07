import {
  ArchiveIcon,
  BellIcon,
  BrainIcon,
  ChartColumnIcon,
  CodeXmlIcon,
  FileDiffIcon,
  FolderGit2Icon,
  GaugeIcon,
  GitBranchIcon,
  InfoIcon,
  KeyboardIcon,
  LockIcon,
  MessageSquareTextIcon,
  MessagesSquareIcon,
  MicIcon,
  MonitorSmartphoneIcon,
  PaletteIcon,
  PencilIcon,
  ShieldCheckIcon,
  ShieldOffIcon,
  SmartphoneIcon,
  SquareTerminalIcon,
  WandSparklesIcon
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
  { id: 'codex', label: 'Codex' },
  { id: 'opencode', label: 'OpenCode' },
  { id: 'gemini', label: 'Gemini' },
  { id: 'muse', label: 'Muse Code' }
] as const

// Only these kinds write commit messages (git.rs refuses the others).
export const COMMIT_AGENT_OPTIONS = [
  { id: 'default', label: 'Default agent' },
  { id: 'claude', label: 'Claude' },
  { id: 'codex', label: 'Codex' }
] as const

// Mirrors CLAUDE_CHEAP_MODEL and CODEX_CHEAP_MODEL in src-tauri/src/git.rs.
export const CHEAPEST_MODEL = { claude: 'haiku', codex: 'gpt-6-luna' } as const

export const FONT_SIZES = [11, 12, 13, 14, 15, 16, 17, 18] as const

// 14 is today's interface: the root font size scales by size / 14, so 13 px body text stays 13 px at the default.
export const INTERFACE_FONT_SIZES = [12, 13, 14, 15, 16, 17, 18] as const

// Mirrors --code-font-family in src/styles/globals.css.
export const DEFAULT_CODE_FONT = "'JetBrains Mono', ui-monospace, 'SF Mono', Menlo, monospace"

// Mirrors --ui-font-family in src/styles/globals.css.
export const DEFAULT_INTERFACE_FONT = "'Geist Variable', sans-serif"

// What follows a picked family, so a font that is missing or lacks a glyph falls back to the bundled stack.
export const FONT_FALLBACKS = {
  code: "ui-monospace, 'SF Mono', Menlo, monospace",
  interface: "'Geist Variable', system-ui, sans-serif"
} as const

export const NOTIFICATION_OPTIONS = [
  { id: 'off', label: 'Off' },
  { id: 'background', label: 'When Mood Code is in the background' },
  { id: 'always', label: 'Always' }
] as const

export const QUIT_OPTIONS = [
  { id: 'immediately', label: 'Immediately' },
  { id: 'hold', label: 'Hold ⌘Q' },
  { id: 'ask', label: 'Ask' }
] as const

export const TIME_FORMAT_OPTIONS = [
  { id: 'relative', label: 'Relative' },
  { id: 'system', label: 'System clock' }
] as const

export const CHAT_WIDTH_OPTIONS = [
  { id: 'narrow', label: 'Narrow', width: '640px' },
  { id: 'comfortable', label: 'Comfortable', width: '760px' },
  { id: 'wide', label: 'Wide', width: '960px' },
  { id: 'full', label: 'Full', width: 'none' }
] as const

export const SEND_WITH_OPTIONS = [
  { id: 'enter', label: 'Enter', hint: 'Shift+Enter for a new line' },
  { id: 'modEnter', label: '⌘Enter', hint: 'Enter for a new line' }
] as const

export const TOOL_CALL_OPTIONS = [
  { id: 'all', label: 'Show all' },
  { id: 'hideSuccessful', label: 'Hide successful' },
  { id: 'finalOnly', label: 'Final answers only' }
] as const

export const DIFF_LAYOUT_OPTIONS = [
  { id: 'split', label: 'Side by side' },
  { id: 'inline', label: 'Inline' }
] as const

// Unchanged lines kept around each change; the rest fold into a "N unchanged lines" bar.
export const DIFF_CONTEXT_OPTIONS = [
  { id: '3', label: '3 lines', lines: 3 },
  { id: '5', label: '5 lines', lines: 5 },
  { id: '10', label: '10 lines', lines: 10 },
  { id: '25', label: '25 lines', lines: 25 },
  { id: 'all', label: 'Whole file', lines: null }
] as const

// Swatches name each palette's own colours, not --diff-added / --diff-deleted, so both show whichever is on.
export const DIFF_COLOR_OPTIONS = [
  {
    id: 'redGreen',
    label: 'Red & green',
    deleted: 'var(--git-deleted)',
    added: 'var(--git-added)'
  },
  {
    id: 'blueOrange',
    label: 'Blue & orange',
    deleted: 'var(--diff-orange)',
    added: 'var(--diff-blue)'
  }
] as const

export const USAGE_DISPLAY_OPTIONS = [
  { id: 'left', label: 'Remaining' },
  { id: 'used', label: 'Used' }
] as const

// `newThreadProject` holds one of these or a project id.
export const NEW_THREAD_PROJECT = { active: 'active', none: 'none' } as const

export const AUTO_SETTLE_DAYS = { min: 1, max: 30 } as const

// Ids match the `[data-theme]` blocks that scripts/themes/generate.ts writes to src/styles/themes.css, and THEMES in
// src-tauri/src/window.rs. The first is the default.
export const THEMES = [
  { id: 'theme', label: 'Theme', scheme: 'dark' },
  { id: 'theme-darker', label: 'Theme Darker', scheme: 'dark' },
  { id: 'github-dark-default', label: 'GitHub Dark Default', scheme: 'dark' },
  { id: 'github-dark-dimmed', label: 'GitHub Dark Dimmed', scheme: 'dark' },
  { id: 'github-dark-high-contrast', label: 'GitHub Dark High Contrast', scheme: 'dark' },
  { id: 'github-light-default', label: 'GitHub Light Default', scheme: 'light' },
  { id: 'github-light-high-contrast', label: 'GitHub Light High Contrast', scheme: 'light' },
  { id: 'dark-modern', label: 'Dark Modern', scheme: 'dark' },
  { id: 'light-modern', label: 'Light Modern', scheme: 'light' },
  { id: 'monokai', label: 'Monokai', scheme: 'dark' },
  { id: 'ocean-dark', label: 'Ocean Dark', scheme: 'dark' },
  { id: 'ocean-light', label: 'Ocean Light', scheme: 'light' },
  { id: 'grove-dark', label: 'Grove Dark', scheme: 'dark' },
  { id: 'grove-light', label: 'Grove Light', scheme: 'light' },
  { id: 'iris-dark', label: 'Iris Dark', scheme: 'dark' },
  { id: 'iris-light', label: 'Iris Light', scheme: 'light' },
  { id: 'ember-dark', label: 'Ember Dark', scheme: 'dark' },
  { id: 'ember-light', label: 'Ember Light', scheme: 'light' }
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
    group: 'Preferences',
    icon: BellIcon,
    rows: [
      {
        field: 'notifications',
        title: 'Notifications',
        description: 'A system notification when a thread finishes, fails or needs your approval.'
      },
      {
        field: 'notifyToast',
        title: 'In-app toast',
        description: 'Show a toast when a thread you are not looking at finishes.'
      },
      {
        field: 'confirmDeleteThread',
        title: 'Confirm before deleting a thread',
        description: 'Ask before a thread and its sub-threads are removed.'
      },
      {
        field: 'confirmCloseTerminal',
        title: 'Confirm before closing a busy terminal',
        description: 'Ask before closing or killing a terminal whose command is still running.'
      },
      {
        field: 'quitMode',
        title: 'Quit with ⌘Q',
        description: 'Holding ⌘Q for a second keeps a stray press from closing every running thread.'
      },
      {
        field: 'keepAwake',
        title: 'Keep the Mac awake while agents work',
        description: 'The Mac does not go to sleep while a turn is running. The display may still sleep.'
      },
      {
        field: 'timeFormat',
        title: 'Time format',
        description: 'How the thread list shows when a thread was last active.'
      }
    ],
    keywords: 'notifications confirm quit sleep awake caffeinate time clock'
  },
  {
    id: 'appearance',
    label: 'Appearance',
    group: 'Preferences',
    icon: PaletteIcon,
    rows: [
      {
        field: 'theme',
        title: 'Theme',
        description: 'Colours for the whole app: panels, editor, chat code and terminal.',
        stacked: true
      },
      {
        field: 'interfaceFontFamily',
        title: 'Interface font',
        description: 'Everything outside code blocks and the terminal.'
      },
      {
        field: 'interfaceFontSize',
        title: 'Interface font size',
        description: 'Scales text and spacing across the app. 14 is the standard size.'
      },
      {
        field: 'codeFontFamily',
        title: 'Code font',
        description: 'The editor, diffs, code in chat and the terminal.'
      },
      { field: 'chatWidth', title: 'Chat width', description: 'How wide the conversation and composer get.' }
    ],
    keywords:
      'theme colours colors dark light darker github high contrast modern monokai ocean grove iris ember t3 create add import custom open vsx vs code font typeface typography monospace size width'
  },
  {
    id: 'chat',
    label: 'Chat',
    group: 'Preferences',
    icon: MessageSquareTextIcon,
    rows: [
      { field: 'sendWith', title: 'Send with', description: 'The key that sends a message from the composer.' },
      {
        field: 'toolCalls',
        title: 'Tool calls',
        description:
          'Final answers only keeps your prompts and the agent’s last reply of each turn, hiding tool calls and working notes.'
      }
    ],
    keywords: 'send enter composer tools transcript'
  },
  {
    id: 'editor',
    label: 'Editor',
    group: 'Preferences',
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
        description: 'Format a file each time you save it. Settings → Formatters picks the formatter for each language.'
      }
    ],
    keywords: 'font size wrap'
  },
  {
    id: 'diffs',
    label: 'Diffs',
    group: 'Preferences',
    icon: FileDiffIcon,
    rows: [
      {
        field: 'diffLayout',
        title: 'Diff layout',
        description: 'Show diffs side by side or inline. The toggle in the diff toolbar changes it per tab.'
      },
      {
        field: 'diffHideWhitespace',
        title: 'Hide whitespace changes',
        description: 'A newly opened diff tab leaves out changes that only touch spaces, tabs or line breaks.'
      },
      {
        field: 'diffWordWrap',
        title: 'Word wrap',
        description: 'Wrap long lines in diff tabs instead of scrolling sideways.'
      },
      {
        field: 'diffLineNumbers',
        title: 'Line numbers',
        description: 'Show line numbers beside both sides of a diff.'
      },
      {
        field: 'diffContext',
        title: 'Context lines',
        description: 'Unchanged lines shown around each change. The rest fold into a bar you can click to expand.'
      },
      {
        field: 'diffColors',
        title: 'Diff colors',
        description: 'Colors for additions and deletions, including change counts.'
      }
    ],
    keywords:
      'diff diffs layout split side by side inline stacked unified whitespace wrap line numbers gutter context expanded collapsed unchanged fold colours colors red green blue orange colorblind additions deletions'
  },
  {
    id: 'formatters',
    label: 'Formatters',
    group: 'Preferences',
    icon: WandSparklesIcon,
    rows: [],
    component: 'formatters',
    keywords:
      'formatters format save prettier biome ruff rustfmt gofmt google-java-format clang-format csharpier swift-format ktlint shfmt black custom command install download uninstall'
  },
  {
    id: 'terminal',
    label: 'Terminal',
    group: 'Preferences',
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
    group: 'Preferences',
    icon: KeyboardIcon,
    rows: [],
    component: 'keybindings',
    keywords: 'keyboard shortcuts keys hotkeys bindings command palette'
  },
  {
    id: 'voice',
    label: 'Voice',
    group: 'Preferences',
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
    // Keeps the `agents` id from before the section was renamed, so links and saved dialog state still open it.
    id: 'agents',
    label: 'Threads',
    group: 'Agents',
    icon: MessagesSquareIcon,
    rows: [
      {
        field: 'defaultAgent',
        title: 'Default agent',
        description: 'The connection a new thread starts with. Add or turn on connections in Providers.',
        group: 'New threads'
      },
      {
        field: 'defaultModel',
        title: 'Default model',
        description: 'The model a new thread starts with, from the default agent’s list.',
        group: 'New threads'
      },
      {
        field: 'defaultEffort',
        title: 'Default effort',
        description: 'The reasoning effort a new thread starts with. Pick a default model that offers a choice.',
        group: 'New threads'
      },
      {
        field: 'fallbackInstance',
        title: 'Fallback model',
        description: 'Used for a new thread when the default model’s account is out of usage.',
        group: 'New threads'
      },
      {
        field: 'access',
        title: 'Access level',
        description: 'How much a new thread’s agent may do without asking. The composer changes it per thread.',
        group: 'New threads'
      },
      {
        field: 'newThreadProject',
        title: 'Project',
        description:
          'Where a new thread starts when you have not picked a project. Each project can set its own model.',
        group: 'New threads'
      },
      {
        field: 'snoozePresets',
        title: 'Snooze options',
        description: 'Choices in every snooze menu, listed soonest first. Weekdays mean the next one after today.',
        stacked: true,
        group: 'Snooze'
      },
      {
        field: 'resumeAfterLimit',
        title: 'Resume after usage limits',
        description:
          'When a turn stops on a Claude or Codex usage limit, send “Continue” once the limit resets. You can cancel it in each thread.',
        group: 'Usage limits'
      },
      {
        field: 'snoozeUntilLimitReset',
        title: 'Snooze until limits reset',
        description:
          'Snooze a thread stopped by a usage limit until the limit resets. Turn on resume to continue it then.',
        group: 'Usage limits'
      },
      {
        field: 'autoSettle',
        title: 'Auto-settle inactive threads',
        description: 'Settle threads with no activity and no running turn, at launch and every hour.',
        group: 'Auto-settle'
      },
      {
        field: 'autoSettleDays',
        title: 'Days of inactivity before auto-settle',
        description: 'Any new prompt brings a settled thread back.',
        group: 'Auto-settle',
        dependsOn: 'autoSettle'
      },
      {
        field: 'autoSettleKeepUnread',
        title: 'Keep threads with unread replies',
        description:
          'Inactivity does not settle a thread whose last reply you have not opened. Pinned threads never settle.',
        group: 'Auto-settle',
        dependsOn: 'autoSettle'
      },
      {
        field: 'settleScheduleRuns',
        title: 'Settle schedule runs automatically when they finish',
        description: 'A finished schedule run moves to Settled; its schedule’s history still opens it.',
        group: 'Auto-settle'
      }
    ],
    keywords:
      'threads new thread default agent model effort reasoning fallback out of usage access permissions project snooze presets options later tonight tomorrow next week remind usage limits quota rate limit reset resume continue wake auto-settle settle inactive idle unread archive schedule'
  },
  {
    // Keeps the `accounts` id that the usage popover opens; the Providers section replaces its body.
    id: 'accounts',
    label: 'Providers',
    group: 'Agents',
    icon: GaugeIcon,
    rows: [],
    component: 'providers',
    keywords:
      'providers instance account usage limits plan sign in claude codex opencode gemini muse models binary config environment'
  },
  {
    id: 'usage',
    label: 'Usage',
    group: 'Agents',
    icon: ChartColumnIcon,
    rows: [
      {
        field: 'usageDisplay',
        title: 'Show usage as',
        description: 'Percent of each limit left, or percent used.'
      },
      {
        field: 'usageModelWindows',
        title: 'Show per-model weekly limits',
        description: 'Also list weekly limits that apply to one model, such as Opus or Spark.'
      },
      {
        field: 'usageInTopBar',
        title: 'Usage button in the top bar',
        description: 'The gauge button beside Settings that opens these meters.'
      }
    ],
    component: 'usage',
    keywords: 'usage limits quota rate limit five hour 5-hour weekly window reset remaining used percent meter top bar'
  },
  {
    id: 'projects',
    label: 'Projects',
    group: 'Agents',
    icon: FolderGit2Icon,
    rows: [],
    component: 'projects',
    keywords: 'project rename icon image pin archive remove scripts defaults folder'
  },
  {
    id: 'archive',
    label: 'Archive',
    group: 'Agents',
    icon: ArchiveIcon,
    rows: [],
    component: 'archive',
    keywords: 'archive archived threads hidden restore delete unarchive'
  },
  {
    id: 'memory',
    label: 'Memory',
    group: 'Agents',
    icon: BrainIcon,
    rows: [],
    component: 'memory',
    keywords: 'memory vault notes remember curator labels obsidian'
  },
  {
    id: 'sourceControl',
    label: 'Source control',
    group: 'Agents',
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
    ],
    component: 'sourceControl',
    keywords:
      'git github gitlab forgejo gitea bitbucket azure devops gh glab fj az cli install sign in login providers command line tools xcode commit'
  },
  {
    id: 'simulators',
    label: 'Simulators',
    group: 'Agents',
    icon: SmartphoneIcon,
    rows: [
      {
        field: 'simulatorsInTopBar',
        title: 'Open simulator button in the top bar',
        description:
          'The phone button beside Usage. The command palette and Window → Open Simulator… work either way.'
      },
      {
        field: 'simulatorColdBoot',
        title: 'Cold boot Android emulators',
        description:
          'Start from a fresh boot instead of the saved quick-boot snapshot. Slower, but fixes an emulator stuck at start.'
      }
    ],
    component: 'simulators',
    keywords:
      'simulators simulator emulators emulator mobile ios iphone ipad android avd virtual device xcode simctl adb sdk boot shut down erase cold boot'
  },
  {
    id: 'devices',
    label: 'Devices',
    group: 'Mood Code',
    icon: MonitorSmartphoneIcon,
    rows: [],
    component: 'devices',
    keywords:
      'devices phone phones mobile remote pair pairing paired qr code scan revoke unpair tailscale lan wifi network port listen address connect connection key reset'
  },
  {
    id: 'about',
    label: 'About',
    group: 'Mood Code',
    icon: InfoIcon,
    rows: [
      {
        field: 'autoCheckUpdates',
        title: 'Automatically check for updates',
        description: 'Checks at launch and every 6 hours, and says when a new version is ready to install.'
      }
    ],
    component: 'about',
    keywords:
      'about version update updates upgrade release releases release notes changelog build commit tauri webview licence licences license licenses github website report issue'
  }
] as const satisfies readonly SettingsSectionDef[]

// Mirrors MODEL_SIZE in src-tauri/src/voice.rs; the backend only reports a size once the file is on disk.
export const VOICE_MODEL_BYTES = 147_951_465
