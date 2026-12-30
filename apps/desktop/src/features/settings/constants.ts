import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import type { RingState } from '@/components/status-ring'
import type { OsPermissionId } from '@/lib/ipc'
import {
  ArchiveIcon,
  BellIcon,
  BracesIcon,
  BrainIcon,
  CableIcon,
  ChartColumnIcon,
  CodeXmlIcon,
  FileDiffIcon,
  FingerprintIcon,
  FolderGit2Icon,
  FolderTreeIcon,
  GaugeIcon,
  GitBranchIcon,
  InfoIcon,
  KeyboardIcon,
  LockIcon,
  MessageSquareTextIcon,
  MessagesSquareIcon,
  MicIcon,
  MonitorSmartphoneIcon,
  MusicIcon,
  PaletteIcon,
  PanelLeftIcon,
  PencilIcon,
  ServerIcon,
  ShieldCheckIcon,
  ShieldOffIcon,
  SlidersHorizontalIcon,
  SmartphoneIcon,
  SquareTerminalIcon,
  TimerIcon,
  WorkflowIcon
} from 'lucide-react'
import type { SettingsField, SettingsRowDef, SettingsSectionDef } from './types'

export const ACCESS_OPTIONS = [
  { id: 'supervised', label: msg`Supervised`, description: msg`Ask before commands and file changes.`, icon: LockIcon },
  {
    id: 'autoEdits',
    label: msg`Auto-accept edits`,
    description: msg`Auto-approve edits, ask before other actions.`,
    icon: PencilIcon
  },
  {
    id: 'auto',
    label: msg`Auto`,
    description: msg`Supported providers approve routine actions; others still ask.`,
    icon: ShieldCheckIcon
  },
  {
    id: 'full',
    label: msg`Full access`,
    description: msg`Allow commands and edits without prompts.`,
    icon: ShieldOffIcon
  }
] as const

// Access levels saved before the four levels existed.
export const LEGACY_ACCESS = { readOnly: 'supervised', edit: 'autoEdits', full: 'full' } as const

export const AGENT_OPTIONS = [
  { id: 'claude', label: 'Claude' },
  { id: 'codex', label: 'Codex' },
  { id: 'opencode', label: 'OpenCode' },
  { id: 'gemini', label: 'Gemini' },
  { id: 'muse', label: 'Muse Code' },
  { id: 'cursor', label: 'Cursor' },
  { id: 'qwen', label: 'Qwen Code' },
  { id: 'minimax', label: 'MiniMax Code' },
  { id: 'grok', label: 'Grok' },
  { id: 'kiro', label: 'Kiro' },
  { id: 'kimi', label: 'Kimi' },
  { id: 'cline', label: 'Cline' },
  { id: 'pi', label: 'Pi' },
  { id: 'ollama', label: 'Ollama' },
  { id: 'custom', label: 'Custom agent' }
] as const

// Only these kinds write commit messages (git/mod.rs refuses the others).
export const COMMIT_AGENT_OPTIONS = [
  { id: 'default', label: msg`Default agent` },
  { id: 'claude', label: 'Claude' },
  { id: 'codex', label: 'Codex' }
] as const

export const TITLE_AGENT_OPTIONS = [
  { id: 'default', label: msg`The thread’s own account` },
  { id: 'claude', label: 'Claude' },
  { id: 'codex', label: 'Codex' }
] as const

// Mirrors CLAUDE_CHEAP_MODEL and CODEX_CHEAP_MODEL in src-tauri/src/agents/ask.rs.
export const CHEAPEST_MODEL = { claude: 'haiku', codex: 'gpt-6-luna' } as const

export const FONT_SIZES = [11, 12, 13, 14, 15, 16, 17, 18] as const

// 14 is today's interface: the root font size scales by size / 14, so 13 px body text stays 13 px at the default.
export const INTERFACE_FONT_SIZES = [12, 13, 14, 15, 16, 17, 18] as const

// Mirrors --code-font-family in src/styles/globals.css.
export const DEFAULT_CODE_FONT = "'IBM Plex Mono', ui-monospace, 'SF Mono', Menlo, monospace"

// Mirrors --ui-font-family in src/styles/globals.css.
export const DEFAULT_INTERFACE_FONT = "'IBM Plex Sans', sans-serif"

// Defaults before Plex; a saved one means the user never picked a font, so it follows the new default.
export const LEGACY_DEFAULT_FONTS: ReadonlyArray<string> = [
  "'JetBrains Mono', ui-monospace, 'SF Mono', Menlo, monospace",
  "'Geist Variable', sans-serif"
]

// What follows a picked family, so a font that is missing or lacks a glyph falls back to the bundled stack.
export const FONT_FALLBACKS = {
  code: "ui-monospace, 'SF Mono', Menlo, monospace",
  interface: "'IBM Plex Sans', system-ui, sans-serif"
} as const

export const POMODORO_START_OPTIONS = [
  { id: 'manual', label: msg`By hand` },
  { id: 'open', label: msg`When Mood Code opens` },
  { id: 'hidden', label: msg`Hidden` }
] as const

export const POMODORO_HOLD_OPTIONS = [
  { id: '3', label: msg`3 seconds` },
  { id: '5', label: msg`5 seconds` },
  { id: '10', label: msg`10 seconds` }
] as const

export const POMODORO_FOCUS_MINUTES = { min: 5, max: 180 } as const

export const POMODORO_BREAK_MINUTES = { min: 1, max: 60 } as const

export const POMODORO_LONG_BREAK_EVERY = { min: 2, max: 10 } as const

export const QUIT_OPTIONS = [
  { id: 'immediately', label: msg`Immediately` },
  { id: 'hold', label: msg`Hold ⌘Q` },
  { id: 'ask', label: msg`Ask` }
] as const

export const THREAD_TIME_OPTIONS = [
  { id: 'relative', label: msg`Relative` },
  { id: 'clock', label: msg`System clock` }
] as const

export const ROW_SPACING_OPTIONS = [
  { id: 'compact', label: msg`Compact` },
  { id: 'normal', label: msg`Normal` },
  { id: 'roomy', label: msg`Roomy` }
] as const

export const PROJECT_ORDER_OPTIONS = [
  { id: 'added', label: msg`As added` },
  { id: 'hand', label: msg`By hand`, hint: msg`Drag a project’s name, or use its menu` },
  { id: 'recent', label: msg`Recently used` },
  { id: 'name', label: msg`Name` }
] as const

export const THREAD_ORDER_OPTIONS = [
  { id: 'activity', label: msg`Last activity` },
  { id: 'created', label: msg`Created` },
  { id: 'needsYou', label: msg`Needs you first`, hint: msg`Then working threads, then the rest` }
] as const

export const MUSIC_PLACE_OPTIONS = [
  { id: 'pages', label: msg`Under the pages` },
  { id: 'settled', label: msg`Above Settled` },
  { id: 'footer', label: msg`Above the buttons at the bottom` }
] as const

export const THREAD_GROUPING_OPTIONS = [
  { id: 'shared', label: msg`When shared` },
  { id: 'always', label: msg`Always` },
  { id: 'never', label: msg`Never` }
] as const

export const WORKTREE_SETTLED_OPTIONS = [
  { id: 'keep', label: msg`Keep it` },
  { id: 'ask', label: msg`Ask me` },
  { id: 'remove', label: msg`Remove it after some days` }
] as const

export const TIME_FORMAT_OPTIONS = [
  { id: 'system', label: msg`System` },
  { id: '12h', label: msg`12-hour` },
  { id: '24h', label: msg`24-hour` }
] as const

// Language names stay in their own language, so a user lost in the other one still finds theirs.
export const LANGUAGE_OPTIONS = [
  { id: 'system', label: msg`System` },
  { id: 'en', label: 'English' },
  { id: 'de', label: 'Deutsch' }
] as const

export const CHAT_WIDTH_OPTIONS = [
  { id: 'narrow', label: msg`Narrow`, width: '640px' },
  { id: 'comfortable', label: msg`Comfortable`, width: '760px' },
  { id: 'wide', label: msg`Wide`, width: '960px' },
  { id: 'full', label: msg`Full`, width: '100%' }
] as const

export const IDE_SIDEBAR_SIDE_OPTIONS = [
  { id: 'right', label: msg`Right` },
  { id: 'left', label: msg`Left` }
] as const

export const EDITOR_INDENT_OPTIONS = [
  { id: 'space-2', label: msg`2 spaces` },
  { id: 'space-4', label: msg`4 spaces` },
  { id: 'space-8', label: msg`8 spaces` },
  { id: 'tab-2', label: msg`Tabs, 2 wide` },
  { id: 'tab-4', label: msg`Tabs, 4 wide` },
  { id: 'tab-8', label: msg`Tabs, 8 wide` }
] as const

export const EDITOR_WHITESPACE_OPTIONS = [
  { id: 'off', label: msg`Off` },
  { id: 'selection', label: msg`In the selection` },
  { id: 'all', label: msg`Everywhere` }
] as const

export const AUTO_SAVE_OPTIONS = [
  { id: 'off', label: msg`Off` },
  { id: 'delay', label: msg`After a moment` },
  { id: 'focus', label: msg`On leaving` }
] as const

export const UPDATE_IMPORTS_OPTIONS = [
  { id: 'ask', label: msg`Ask` },
  { id: 'always', label: msg`Always` },
  { id: 'never', label: msg`Never` }
] as const

export const SEND_WITH_OPTIONS = [
  { id: 'enter', label: msg`Enter`, hint: msg`Shift+Enter for a new line` },
  { id: 'modEnter', label: msg`⌘Enter`, hint: msg`Enter for a new line` }
] as const

export const ENTER_WHILE_WORKING_OPTIONS = [
  { id: 'queue', label: msg`Queues it` },
  { id: 'now', label: msg`Sends right away` }
] as const

export const OPEN_THREAD_OPTIONS = [
  { id: 'end', label: msg`The end` },
  { id: 'lastPrompt', label: msg`My last message` },
  { id: 'left', label: msg`Where I left it`, hint: msg`Remembered until you quit Mood Code` }
] as const

export const HTML_PAGE_OPTIONS = [
  { id: 'page', label: msg`Show the page` },
  { id: 'line', label: msg`Show one line` }
] as const

export const TOOL_CALL_OPTIONS = [
  { id: 'all', label: msg`Show all` },
  { id: 'hideSuccessful', label: msg`Hide successful` },
  { id: 'finalOnly', label: msg`Final answers only` }
] as const

export const MERGE_WITH_OPTIONS = [
  { id: 'last', label: msg`Last used` },
  { id: 'squash', label: msg`Squash` },
  { id: 'merge', label: msg`Merge commit` },
  { id: 'rebase', label: msg`Rebase` }
] as const

export const AGENT_CREDITS_OPTIONS = [
  { id: 'keep', label: msg`Leave as they are` },
  { id: 'leaveOut', label: msg`Leave out` }
] as const

export const DIFF_FILES_OPTIONS = [
  { id: 'open', label: msg`Open` },
  { id: 'closed', label: msg`Closed` },
  { id: 'generated', label: msg`Closed if generated`, hint: msg`Or longer than 500 lines` }
] as const

export const DIFF_LAYOUT_OPTIONS = [
  { id: 'split', label: msg`Side by side` },
  { id: 'inline', label: msg`Inline` }
] as const

// Unchanged lines kept around each change; the rest fold into a "N unchanged lines" bar.
export const DIFF_CONTEXT_OPTIONS = [
  { id: '3', label: msg`3 lines`, lines: 3 },
  { id: '5', label: msg`5 lines`, lines: 5 },
  { id: '10', label: msg`10 lines`, lines: 10 },
  { id: '25', label: msg`25 lines`, lines: 25 },
  { id: 'all', label: msg`Whole file`, lines: null }
] as const

// Swatches name each palette's own colours, not --diff-added / --diff-deleted, so both show whichever is on.
export const DIFF_COLOR_OPTIONS = [
  {
    id: 'redGreen',
    label: msg`Red & green`,
    deleted: 'var(--git-deleted)',
    added: 'var(--git-added)'
  },
  {
    id: 'blueOrange',
    label: msg`Blue & orange`,
    deleted: 'var(--diff-orange)',
    added: 'var(--diff-blue)'
  }
] as const

export const USAGE_DISPLAY_OPTIONS = [
  { id: 'left', label: msg`Remaining` },
  { id: 'used', label: msg`Used` }
] as const

export const OPTION_AS_ALT_OPTIONS = [
  { id: 'off', label: msg`Off` },
  { id: 'left', label: msg`Left Option` },
  { id: 'right', label: msg`Right Option` },
  { id: 'both', label: msg`Both` }
] as const

export const SCROLL_SPEED_OPTIONS = [
  { id: '0.5', label: msg`Slow` },
  { id: '1', label: msg`Normal` },
  { id: '2', label: msg`Fast` },
  { id: '3', label: msg`Fastest` }
] as const

export const FAST_SCROLL_SPEED_OPTIONS = [
  { id: '3', label: msg`3×` },
  { id: '5', label: msg`5×` },
  { id: '10', label: msg`10×` }
] as const

export const SCROLLBACK_OPTIONS = [
  { id: '5000', label: msg`5,000 lines` },
  { id: '10000', label: msg`10,000 lines` },
  { id: '25000', label: msg`25,000 lines` },
  { id: '50000', label: msg`50,000 lines` }
] as const

export const TERMINAL_CURSOR_OPTIONS = [
  { id: 'block', label: msg`Block` },
  { id: 'bar', label: msg`Bar` },
  { id: 'underline', label: msg`Underline` }
] as const

export const TERMINAL_LINE_HEIGHT_OPTIONS = [
  { id: '1', label: msg`Tight` },
  { id: '1.2', label: msg`Normal` },
  { id: '1.5', label: msg`Roomy` }
] as const

export const CONTRAST_OPTIONS = [
  { id: 'system', label: msg`System` },
  { id: 'standard', label: msg`Standard` },
  { id: 'higher', label: msg`Higher` },
  { id: 'highest', label: msg`Highest` }
] as const

export const MOTION_OPTIONS = [
  { id: 'system', label: msg`System` },
  { id: 'reduced', label: msg`Reduced` }
] as const

export const TERMINAL_GPU_OPTIONS = [
  { id: 'auto', label: msg`Auto` },
  { id: 'on', label: msg`On` },
  { id: 'off', label: msg`Off` }
] as const

export const OS_PERMISSIONS: Record<OsPermissionId, { title: MessageDescriptor; description: MessageDescriptor }> = {
  microphone: { title: msg`Microphone`, description: msg`Dictation in the composer.` },
  camera: { title: msg`Camera`, description: msg`Simulators and tools that agents run with the camera.` },
  screenRecording: {
    title: msg`Screen recording`,
    description: msg`Agents and tools that take screenshots of other windows.`
  },
  accessibility: { title: msg`Accessibility`, description: msg`Agents and tools that control other apps.` },
  filesAndFolders: {
    title: msg`Files and folders`,
    description: msg`The terminal, editor and agents in Documents, Desktop and Downloads. Without it, Tab completion and ls there fail.`
  },
  fullDiskAccess: {
    title: msg`Full Disk Access`,
    description: msg`Every folder, as in a normal terminal, including Mail, Messages and Safari data.`
  },
  automation: {
    title: msg`Automation`,
    description: msg`Agents that script other apps with AppleScript. macOS asks for each app the first time.`
  },
  localNetwork: {
    title: msg`Local network`,
    description: msg`The phone app connecting over Wi-Fi. macOS asks the first time the phone server starts.`
  },
  firewall: { title: msg`Firewall`, description: msg`Lets the phone app reach this computer over the network.` },
  developerMode: {
    title: msg`Developer Mode`,
    description: msg`Symbolic links, which skill installs use.`
  },
  screenCapture: {
    title: msg`Screen capture`,
    description: msg`Agents and tools that take screenshots, through the desktop portal on Wayland.`
  },
  kvm: { title: msg`Android emulator`, description: msg`The emulator needs access to /dev/kvm, through the kvm group.` }
}

// `newThreadProject` holds one of these or a project id.
export const NEW_THREAD_PROJECT = { active: 'active', none: 'none' } as const

export const AUTO_SETTLE_DAYS = { min: 1, max: 30 } as const

export const WORKTREE_INACTIVE_DAYS = { min: 1, max: 365 } as const

export const WORKTREE_SETTLED_DAYS = { min: 0, max: 365 } as const

export const SUB_THREADS_MAX = { min: 1, max: 20 } as const

export const SUB_THREAD_DEPTH = { min: 1, max: 8 } as const

// Ids match the `[data-theme]` blocks that scripts/themes/generate.ts writes to src/styles/themes.css, and THEMES in
// src-tauri/src/app/window.rs. The first is the default.
export const THEMES = [
  { id: 'theme', label: 'Mood', scheme: 'dark' },
  { id: 'theme-darker', label: 'Mood Darker', scheme: 'dark' },
  { id: 'mood-light', label: 'Mood Light', scheme: 'light' },
  { id: 'github-dark-default', label: 'GitHub Dark Default', short: 'GitHub Dark', scheme: 'dark' },
  { id: 'github-dark-dimmed', label: 'GitHub Dark Dimmed', scheme: 'dark' },
  { id: 'github-dark-high-contrast', label: 'GitHub Dark High Contrast', short: 'GitHub Dark HC', scheme: 'dark' },
  { id: 'github-light-default', label: 'GitHub Light Default', short: 'GitHub Light', scheme: 'light' },
  { id: 'github-light-high-contrast', label: 'GitHub Light High Contrast', short: 'GitHub Light HC', scheme: 'light' },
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
  'ar',
  'bg',
  'ca',
  'cs',
  'da',
  'de',
  'el',
  'en',
  'es',
  'et',
  'fa',
  'fi',
  'fr',
  'he',
  'hi',
  'hr',
  'hu',
  'id',
  'it',
  'ja',
  'kk',
  'ko',
  'lt',
  'lv',
  'mn',
  'ms',
  'nl',
  'no',
  'pl',
  'pt',
  'ro',
  'ru',
  'sk',
  'sl',
  'sr',
  'sv',
  'th',
  'tr',
  'uk',
  'ur',
  'vi',
  'zh'
] as const

export const SETTINGS_SECTIONS = [
  {
    // Keeps the `agents` id from before the section was renamed, so links and saved dialog state still open it.
    id: 'agents',
    label: msg`Threads`,
    description: msg`What a new thread starts with, what happens at a usage limit, and when threads settle.`,
    group: msg`Agents`,
    icon: MessagesSquareIcon,
    rows: [
      {
        field: 'defaultAgent',
        title: msg`Default agent`,
        description: msg`The connection a new thread starts with. Add or turn on connections in Providers.`,
        group: msg`New threads`
      },
      {
        field: 'defaultModel',
        title: msg`Default model`,
        description: msg`The model a new thread starts with, from the default agent’s list.`,
        group: msg`New threads`
      },
      {
        field: 'defaultEffort',
        title: msg`Default effort`,
        description: msg`The reasoning effort a new thread starts with. Pick a default model that offers a choice.`,
        group: msg`New threads`
      },
      {
        field: 'access',
        title: msg`Access level`,
        description: msg`How much a new thread’s agent may do without asking. The statusline changes it per thread.`,
        stacked: true,
        group: msg`New threads`
      },
      {
        field: 'newThreadProject',
        title: msg`Project`,
        description: msg`Where a new thread starts when you have not picked a project. Each project can set its own model.`,
        group: msg`New threads`
      },
      {
        field: 'threadTitles',
        title: msg`Write thread titles`,
        description: msg`A small model names a thread from your first prompt, or from the first answer when the prompt says too little. Off, the title is the prompt’s first line.`,
        group: msg`Titles`
      },
      {
        field: 'titleAgent',
        title: msg`Title agent`,
        description: msg`The account that writes the titles. Only Claude and Codex can: a thread on another agent keeps its first line until you pick one here.`,
        group: msg`Titles`,
        dependsOn: 'threadTitles'
      },
      {
        field: 'titleModel',
        title: msg`Title model`,
        description: msg`Cheapest is fast and low-cost. Pick an account above to choose another model.`,
        group: msg`Titles`,
        dependsOn: 'threadTitles'
      },
      {
        field: 'htmlPages',
        title: msg`HTML pages`,
        description: msg`A page an agent makes shows in the thread itself, or as one line you can open.`,
        group: msg`In a thread`
      },
      {
        field: 'suggestPrompts',
        title: msg`Suggest prompts with Tab`,
        description: msg`Tab in an empty message box offers what to send next: the agent’s guess and texts from its last reply. Claude and Codex use a little of your usage limit for the guess.`,
        group: msg`In a thread`,
        keywords: msg`suggestion next prompt autocomplete`
      },
      {
        field: 'jobReviewer',
        title: msg`Jobs are reviewed by`,
        description: msg`Who reads a job’s changes before they come to you. No other account is ever tried on its own. A recipe with its own reviewer keeps it.`,
        group: msg`Jobs`,
        keywords: msg`review reviewer account connection`
      },
      {
        field: 'jobReviewerModel',
        title: msg`Reviewer’s model`,
        description: msg`Pick an account above to choose its model.`,
        group: msg`Jobs`,
        keywords: msg`review reviewer job`
      },
      {
        field: 'snoozePresets',
        title: msg`Snooze options`,
        description: msg`Choices in every snooze menu, listed soonest first. Weekdays mean the next one after today.`,
        stacked: true,
        group: msg`Snooze`
      },
      {
        field: 'fallbackChain',
        title: msg`Fallback chain`,
        description: msg`When a thread’s account hits its usage limit, the thread moves to the next account here with room and continues. A new thread whose account is out of usage starts on the first one.`,
        stacked: true,
        group: msg`Usage limits`
      },
      {
        field: 'resumeAfterLimit',
        title: msg`Resume after usage limits`,
        description: msg`When a turn stops on a Claude or Codex usage limit, send “Continue” once the limit resets. You can cancel it in each thread.`,
        group: msg`Usage limits`
      },
      {
        field: 'snoozeUntilLimitReset',
        title: msg`Snooze until limits reset`,
        description: msg`Snooze a thread stopped by a usage limit until the limit resets. Turn on resume to continue it then.`,
        group: msg`Usage limits`
      },
      {
        field: 'autoSettle',
        title: msg`Auto-settle inactive threads`,
        description: msg`Settle threads with no activity and no running turn, at launch and every hour.`,
        group: msg`Settling`
      },
      {
        field: 'autoSettleDays',
        title: msg`Days of inactivity before auto-settle`,
        description: msg`Any new prompt brings a settled thread back.`,
        group: msg`Settling`,
        dependsOn: 'autoSettle'
      },
      {
        field: 'autoSettleKeepUnread',
        title: msg`Keep threads with unread replies`,
        description: msg`Inactivity does not settle a thread whose last reply you have not opened. Pinned threads never settle.`,
        group: msg`Settling`,
        dependsOn: 'autoSettle'
      },
      {
        field: 'autoSettleKeepOpenPr',
        title: msg`Keep threads with an open pull request`,
        description: msg`Inactivity does not settle a thread that waits for a review or a merge.`,
        group: msg`Settling`,
        dependsOn: 'autoSettle',
        keywords: msg`github pr`
      },
      {
        field: 'settleMerged',
        title: msg`Settle threads whose pull request was merged`,
        description: msg`Once every open pull request of the thread is merged. The thread you are looking at waits until you leave it, and pinned threads stay.`,
        group: msg`Settling`,
        keywords: msg`github pr merge done`
      },
      {
        field: 'settleScheduleRuns',
        title: msg`Settle automation runs automatically when they finish`,
        description: msg`A finished automation run is marked settled. Runs live only in their automation’s History either way.`,
        group: msg`Settling`
      }
    ],
    keywords: msg`threads sidebar group worktree branch new thread default agent title titles name small model effort reasoning fallback chain failover switch account hand-off handoff out of usage access permissions project snooze presets options later tonight tomorrow next week remind usage limits quota rate limit reset resume continue wake auto-settle settle inactive idle unread archive automation schedule`
  },
  {
    id: 'orchestration',
    label: msg`Orchestration`,
    description: msg`How an agent starts and leads sub-threads, and what they may do on their own.`,
    group: msg`Agents`,
    icon: WorkflowIcon,
    rows: [
      {
        field: 'subThreadsMax',
        title: msg`Sub-threads running at once`,
        description: msg`How many sub-threads one thread’s agent can run at the same time. More wait for a free slot.`,
        group: msg`Sub-threads`
      },
      {
        field: 'subThreadDepth',
        title: msg`Worker nesting limit`,
        description: msg`How deep sub-threads nest. At 1, only the thread you started can start others.`,
        group: msg`Sub-threads`
      },
      {
        field: 'subThreadsOtherProviders',
        title: msg`Allow other providers for sub-threads`,
        description: msg`A sub-thread may run on another provider whenever the agent asks. Off, only when your latest prompt names that provider.`,
        group: msg`Sub-threads`
      },
      {
        field: 'subThreadsAutoClose',
        title: msg`Close finished sub-threads`,
        description: msg`Two minutes after its result reached the parent, a sub-thread settles and its agent process ends. Its worktree stays, and a new prompt brings it back.`,
        group: msg`Sub-threads`
      },
      {
        field: 'coordinatorsApprove',
        title: msg`Let coordinators approve permissions`,
        description: msg`When a sub-thread asks for permission, its parent thread’s agent may allow it once or deny it, up to the parent’s own access level. You can still answer first. Protected files, elevated commands, anything but a plain command or file change, and work that someone else asked a bot for always wait for you.`,
        group: msg`Permissions`
      }
    ],
    component: 'orchestration',
    keywords: msg`orchestration coordinator parent sub-thread subthread parallel workers depth nesting nested cap limit close finished settle approve permissions phases tools mcp check hand off prompts`
  },
  {
    // Keeps the `accounts` id that the usage popover opens; the Providers section replaces its body.
    id: 'accounts',
    label: msg`Providers`,
    description: msg`The agent CLIs Mood Code drives, their accounts, models and environment.`,
    group: msg`Agents`,
    icon: GaugeIcon,
    rows: [],
    component: 'providers',
    keywords: msg`providers instance account usage limits plan sign in claude codex opencode gemini muse models binary config environment`
  },
  {
    id: 'usage',
    label: msg`Usage`,
    description: msg`How much of each account’s limits is left, and how the meters show it.`,
    group: msg`Agents`,
    icon: ChartColumnIcon,
    rows: [
      {
        field: 'usageDisplay',
        title: msg`Show usage as`,
        description: msg`Percent of each limit left, or percent used.`
      },
      {
        field: 'usageModelWindows',
        title: msg`Show per-model weekly limits`,
        description: msg`Also list weekly limits that apply to one model, such as Opus or Spark.`
      }
    ],
    component: 'usage',
    keywords: msg`usage limits quota rate limit five hour 5-hour weekly window reset remaining used percent meter`
  },
  {
    id: 'memory',
    label: msg`Memory`,
    description: msg`Notes about you and your projects that agents read by their labels.`,
    group: msg`Agents`,
    icon: BrainIcon,
    rows: [],
    component: 'memory',
    keywords: msg`memory vault notes remember curator labels obsidian`
  },
  {
    id: 'permissions',
    label: msg`Permissions`,
    description: msg`What this computer lets Mood Code use, and where to grant the rest.`,
    group: msg`Agents`,
    icon: FingerprintIcon,
    rows: [],
    component: 'permissions',
    keywords: msg`permissions privacy security microphone camera screen recording accessibility files folders documents desktop downloads terminal full disk access automation local network firewall developer mode symlinks kvm emulator portal grant allow`
  },
  {
    id: 'projects',
    label: msg`Projects`,
    description: msg`Each project’s name, icon, scripts and the defaults its threads start with.`,
    group: msg`Workspace`,
    icon: FolderGit2Icon,
    rows: [],
    component: 'projects',
    keywords: msg`project rename icon image pin archive remove scripts defaults folder`
  },
  {
    id: 'worktrees',
    label: msg`Worktrees`,
    description: msg`Where new worktrees go, what they start from and when they are cleaned up.`,
    group: msg`Workspace`,
    icon: FolderTreeIcon,
    rows: [
      {
        field: 'worktreeLocation',
        title: msg`Worktree location`,
        description: msg`The folder new worktrees go in. Empty uses Mood Code’s data folder. Existing worktrees stay where they are.`,
        group: msg`New worktrees`
      },
      {
        field: 'worktreeFromRemote',
        title: msg`Start from remote`,
        description: msg`Fetch first, then branch from the base branch’s tip on the remote. Without a remote, or offline, the local branch is used.`,
        group: msg`New worktrees`
      },
      {
        field: 'worktreeBranchPrefix',
        title: msg`Branch prefix`,
        description: msg`Put before each new worktree branch, as in mood/fix-login. Leave empty for none.`,
        group: msg`New worktrees`
      },
      {
        field: 'worktreeDeleteWithThread',
        title: msg`Delete a worktree when its thread is deleted`,
        description: msg`Not while another thread uses it. A worktree with uncommitted changes or ignored files that would be lost is never deleted, and its branch is always kept.`,
        group: msg`Cleanup`
      },
      {
        field: 'worktreeDeleteMerged',
        title: msg`Delete worktrees whose branch is merged`,
        description: msg`Merged into the default branch, here or on the remote. Checked at launch and every hour.`,
        group: msg`Cleanup`
      },
      {
        field: 'worktreeDeleteInactive',
        title: msg`Delete worktrees of inactive threads`,
        description: msg`When the thread has had no activity for the days below. Checked at launch and every hour.`,
        group: msg`Cleanup`
      },
      {
        field: 'worktreeInactiveDays',
        title: msg`Days of inactivity`,
        description: msg`Any new prompt counts as activity. A running thread keeps its worktree.`,
        group: msg`Cleanup`,
        dependsOn: 'worktreeDeleteInactive'
      },
      {
        field: 'worktreeWhenSettled',
        title: msg`When every thread in a worktree is settled`,
        description: msg`Removing keeps the branch. A worktree with uncommitted changes, commits that are not pushed, ignored files that would be lost, unsaved text, a busy terminal, a running thread or a pin always stays.`,
        group: msg`Cleanup`
      },
      {
        field: 'worktreeSettledDays',
        title: msg`Days after settling`,
        description: msg`Counted from the last thread settled in the worktree; restoring a thread stops the count. 0 removes it at once. Checked at launch and every hour. A thread you continue later gets its worktree again.`,
        group: msg`Cleanup`,
        dependsOn: (settings) => settings.worktreeWhenSettled === 'remove'
      }
    ],
    component: 'worktrees',
    keywords: msg`worktree worktrees git branch prefix mood location folder remote fetch origin cleanup delete remove merged settled inactive stale`
  },
  {
    id: 'sourceControl',
    label: msg`Source control`,
    description: msg`Git, the hosting CLIs, commit messages and pull requests.`,
    group: msg`Workspace`,
    icon: GitBranchIcon,
    rows: [
      {
        field: 'commitAgent',
        title: msg`Commit message agent`,
        description: msg`Writes commit messages for ✨ and for Commit & push when the message box is empty.`,
        group: msg`Commits`
      },
      {
        field: 'commitModel',
        title: msg`Commit message model`,
        description: msg`Cheapest is fast and low-cost. Pick Claude or Codex above to choose another model.`,
        group: msg`Commits`
      },
      {
        field: 'commitAskDefaultBranch',
        title: msg`Ask before committing to the default branch`,
        description: msg`Offers to check out a feature branch first when you commit on main or the remote’s default branch.`,
        group: msg`Commits`
      },
      {
        field: 'commitEditFirst',
        title: msg`Always let me edit the commit message first`,
        description: msg`Commit & push opens the generated message for you to change before it commits.`,
        group: msg`Commits`
      },
      {
        field: 'commitStyleHint',
        title: msg`Message style`,
        description: msg`Passed to the model that writes commit messages. Leave empty for conventional commits.`,
        group: msg`Commits`
      },
      {
        field: 'prDraft',
        title: msg`Create as draft`,
        description: msg`New pull requests open as drafts, so nobody is asked to review them yet.`,
        group: msg`Pull requests`
      },
      {
        field: 'prUseTemplate',
        title: msg`Use the repository’s template`,
        description: msg`When the repository has a pull request template, the description starts from it.`,
        group: msg`Pull requests`
      },
      {
        field: 'prFillWithAgent',
        title: msg`Write the title and description with the commit message agent`,
        description: msg`The agent reads the branch’s commits and changes, and fills in the template when there is one. Without it, the commits give the text.`,
        group: msg`Pull requests`
      },
      {
        field: 'prOpenInBrowser',
        title: msg`Open the pull request in the browser`,
        description: msg`After creating it. Otherwise a notice links to it.`,
        group: msg`Pull requests`
      },
      {
        field: 'mergeWith',
        title: msg`Merge pull requests with`,
        description: msg`What the merge dialog starts on. When the repository does not allow it, the dialog starts on one it allows.`,
        group: msg`Pull requests`,
        keywords: msg`squash rebase merge commit method`
      },
      {
        field: 'agentCredits',
        title: msg`Agent credits`,
        description: msg`Leave out removes lines such as “Co-Authored-By: Claude” from the commits and pull requests you make here, and tells Claude Code to add none from its next start. Other agents have no setting for it. Lines for people stay, and no older commit changes.`,
        group: msg`Credits`,
        keywords: msg`co-authored-by coauthor attribution trailer generated with claude codex copilot cursor`
      },
      {
        field: 'keepMainUpToDate',
        title: msg`Keep local main up to date`,
        description: msg`When Mood Code fetches, such as for a worktree that starts from the remote, the local default branch moves up to the remote’s. Skipped when it has commits of its own, or is checked out with uncommitted changes.`,
        group: msg`Branches`
      }
    ],
    component: 'sourceControl',
    keywords: msg`git github gitlab forgejo gitea bitbucket azure devops gh glab fj az cli install sign in login providers command line tools xcode commit pull request pr draft template browser main fetch fast-forward`
  },
  {
    id: 'archive',
    label: msg({ message: 'Archive', context: 'settings section' }),
    description: msg`Archived threads. Restore one to bring it back, or delete it for good.`,
    group: msg`Workspace`,
    icon: ArchiveIcon,
    rows: [],
    component: 'archive',
    keywords: msg`archive archived threads hidden restore delete unarchive`
  },
  {
    id: 'editor',
    label: msg`Editor`,
    description: msg`Text, wrapping, indentation, AI suggestions, saving and language servers in the code editor.`,
    group: msg`Editing`,
    icon: CodeXmlIcon,
    rows: [
      {
        field: 'editorFontSize',
        title: msg`Font size`,
        description: msg`Text size in the code editor, in pixels.`,
        group: msg`Reading`
      },
      {
        field: 'editorWordWrap',
        title: msg`Word wrap`,
        description: msg`Wrap long lines at the panel edge instead of scrolling sideways.`,
        group: msg`Reading`
      },
      {
        field: 'editorBreadcrumbs',
        title: msg`Breadcrumbs`,
        description: msg`The folders, the file and the function the cursor is in, above the code. Each opens a menu.`,
        group: msg`Reading`
      },
      {
        field: 'editorStickyScroll',
        title: msg`Sticky scroll`,
        description: msg`The first lines of the class and function you are in stay at the top while you scroll, at most five.`,
        group: msg`Reading`
      },
      {
        field: 'editorIndentGuides',
        title: msg`Indent guides`,
        description: msg`Thin lines down each level of indentation. The one around the cursor is stronger.`,
        group: msg`Reading`
      },
      {
        field: 'editorBracketColors',
        title: msg`Colored brackets`,
        description: msg`Give each pair of brackets the color of its depth, so the two that belong together match.`,
        group: msg`Reading`
      },
      {
        field: 'editorWhitespace',
        title: msg`Show spaces and tabs`,
        description: msg`Spaces as dots and tabs as arrows.`,
        group: msg`Reading`
      },
      {
        field: 'editorRulers',
        title: msg`Rulers`,
        description: msg`Lines after these columns, such as 80, 120. Leave empty for none. A line length in an .editorconfig comes first.`,
        group: msg`Reading`
      },
      {
        field: 'editorIndent',
        title: msg`Indentation`,
        description: msg`For new files, and for files that do not show their own. An .editorconfig comes first.`,
        group: msg`Typing`
      },
      {
        field: 'editorLinkedTags',
        title: msg`Keep both tags the same`,
        description: msg`When you change the name of an opening tag in HTML, JSX or XML, its closing tag changes with it, and the other way round.`,
        group: msg`Typing`
      },
      {
        field: 'editorEmmet',
        title: msg`Emmet`,
        description: msg`In HTML, CSS and JSX, Tab turns a short form such as ul>li*3 or m10 into the full code. It is also in the list of completions.`,
        group: msg`Typing`
      },
      {
        field: 'codeSuggestionProvider',
        title: msg`Provider`,
        description: msg`An AI model writes the next piece of code in gray at the cursor, and Tab takes it. You bring your own key.`,
        keywords: msg`ai completion autocomplete ghost text copilot openai anthropic openrouter mistral ollama api key`,
        group: msg`AI suggestions`
      },
      {
        field: 'codeSuggestionSetups',
        title: msg`Key and model`,
        description: msg`Each provider keeps its own. Keys are stored on this computer and are never part of exported settings.`,
        keywords: msg`ai suggestions api key address model effort reasoning test`,
        group: msg`AI suggestions`,
        stacked: true,
        dependsOn: (settings) => settings.codeSuggestionProvider !== null
      },
      {
        field: 'codeSuggestions',
        title: msg`Show suggestions`,
        description: msg`Off, no code is sent from any file. Each project has its own switch in its Project settings.`,
        keywords: msg`ai completion autocomplete ghost text off privacy`,
        group: msg`AI suggestions`,
        dependsOn: (settings) => settings.codeSuggestionProvider !== null
      },
      {
        field: 'codeSuggestionsAutomatic',
        title: msg`Suggest while you type`,
        description: msg`Asks each time you pause. Off, it asks only when you press the shortcut of Ask for a suggestion, which you find in Keybindings.`,
        keywords: msg`ai suggestions automatic pause shortcut cost`,
        group: msg`AI suggestions`,
        dependsOn: (settings) => settings.codeSuggestionProvider !== null && settings.codeSuggestions
      },
      {
        field: 'autoSave',
        title: msg`Auto save`,
        description: msg`Save changed files by themselves. Nothing is formatted while you type, only once you leave the file.`,
        group: msg`Saving`
      },
      {
        field: 'formatOnSave',
        title: msg`Format on save`,
        description: msg`Format a file each time you save it. Each language plugin on the Plugins page picks its formatter.`,
        group: msg`Saving`
      },
      {
        field: 'organizeImportsOnSave',
        title: msg`Organize imports on save`,
        description: msg`Sort the imports each time you save, when the language server can. Organize imports (⌥⇧O) removes unused ones too. A save never waits longer than three seconds for it.`,
        group: msg`Saving`
      },
      {
        field: 'trimTrailingSpaces',
        title: msg`Remove trailing spaces on save`,
        description: msg`Take spaces and tabs off the end of each line when you save. Markdown files keep them, and an .editorconfig comes first.`,
        group: msg`Saving`
      },
      {
        field: 'finalNewline',
        title: msg`End files with a new line`,
        description: msg`Add a line break to the end of a file when you save. An .editorconfig comes first.`,
        group: msg`Saving`
      },
      {
        field: 'editorPreviewTabs',
        title: msg`Preview tabs`,
        description: msg`A file you open with one click shows in a tab the next one takes over. It stays when you edit it, or double-click the file or its tab.`,
        group: msg`Tabs and windows`
      },
      {
        field: 'ideSidebarSide',
        title: msg`IDE window sidebar`,
        description: msg`The side of the editor the sidebar with Files, Search and the other tabs is on when an IDE window opens. Move IDE sidebar to the other side switches it in an open window.`,
        group: msg`Tabs and windows`
      },
      {
        field: 'askBeforeClosing',
        title: msg`Ask before closing an IDE window`,
        description: msg`Ask what to do with unsaved files when you close an IDE window. Off, they are kept and come back with the window.`,
        group: msg`Tabs and windows`
      },
      {
        field: 'editorChangeMarks',
        title: msg`Change marks`,
        description: msg`Bars beside the lines that differ from the last commit. A click shows the lines from before, to put them back or stage the change.`,
        keywords: msg`git gutter diff hunk stage revert`,
        group: msg`Git`
      },
      {
        field: 'editorBlame',
        title: msg`Commit of the current line`,
        description: msg`Who last changed the line the cursor is on, and when, at the end of the line. Point at it to see the commit.`,
        keywords: msg`git blame author annotate`,
        group: msg`Git`
      },
      {
        field: 'languageFeatures',
        title: msg`Language features`,
        description: msg`Types and docs on hover, errors and warnings in the code and Go to Definition, from the language server and linter of each installed language plugin.`,
        group: msg`Language servers`
      },
      {
        field: 'editorInlayHints',
        title: msg`Inlay hints`,
        description: msg`Types and parameter names from the language server, shown between the code.`,
        keywords: msg`types parameter names annotations`,
        group: msg`Language servers`,
        dependsOn: 'languageFeatures'
      },
      {
        field: 'editorSemanticColors',
        title: msg`Colors from the language server`,
        description: msg`Color names by what they are, such as a function kept in a variable, where the language server says so.`,
        keywords: msg`semantic highlighting tokens syntax colours`,
        group: msg`Language servers`,
        dependsOn: 'languageFeatures'
      },
      {
        field: 'updateImportsOnMove',
        title: msg`Update imports when a file moves`,
        description: msg`When you rename or move a file in Files, change the imports that name it. Undo brings back both.`,
        keywords: msg`rename move file path import refactor`,
        group: msg`Language servers`
      }
    ],
    component: 'editor',
    keywords: msg`font size wrap breadcrumbs sticky scroll outline preview tabs indent tabs spaces editorconfig trailing whitespace final newline auto save autosave format language server lsp typescript javascript hover errors diagnostics definition tsserver node ide sidebar left right side indent guides bracket pair colors colours whitespace rulers column emmet closing tag linked html jsx ai suggestions completion api key model`
  },
  {
    id: 'snippets',
    label: msg`Snippets`,
    description: msg`Text you type often, put in from the list of completions. They work as in VS Code.`,
    group: msg`Editing`,
    icon: BracesIcon,
    rows: [],
    component: 'snippets',
    keywords: msg`snippet snippets template prefix placeholder tab stop completion vs code import export code-snippets`
  },
  {
    id: 'diffs',
    label: msg`Diffs`,
    description: msg`How changes read in diff tabs and in a turn’s changed files.`,
    group: msg`Editing`,
    icon: FileDiffIcon,
    rows: [
      {
        field: 'diffLayout',
        title: msg`Diff layout`,
        description: msg`Show diffs side by side or inline. The toggle in the diff toolbar changes it per tab.`
      },
      {
        field: 'diffFilesStart',
        title: msg`Files start`,
        description: msg`In a pull request and in a turn’s changes. Generated files are lock files, minified files and what .gitattributes marks linguist-generated. A file you open in a tab of its own always shows.`,
        keywords: msg`collapsed closed folded generated lock files minified large`
      },
      {
        field: 'diffHideWhitespace',
        title: msg`Hide whitespace changes`,
        description: msg`A newly opened diff tab leaves out changes that only touch spaces, tabs or line breaks.`
      },
      {
        field: 'diffWordWrap',
        title: msg`Word wrap`,
        description: msg`Wrap long lines in diff tabs instead of scrolling sideways.`
      },
      {
        field: 'diffLineNumbers',
        title: msg`Line numbers`,
        description: msg`Show line numbers beside both sides of a diff.`
      },
      {
        field: 'diffContext',
        title: msg`Context lines`,
        description: msg`Unchanged lines shown around each change. The rest fold into a bar you can click to expand.`
      },
      {
        field: 'diffColors',
        title: msg`Diff colors`,
        description: msg`Colors for additions and deletions, including change counts.`
      }
    ],
    keywords: msg`diff diffs layout split side by side inline stacked unified whitespace wrap line numbers gutter context expanded collapsed unchanged fold colours colors red green blue orange colorblind additions deletions`
  },
  {
    id: 'terminal',
    label: msg`Terminal`,
    description: msg`The shell, the mouse and clipboard, scrolling and drawing in the terminal.`,
    group: msg`Editing`,
    icon: SquareTerminalIcon,
    rows: [
      { field: 'terminalFontSize', title: msg`Font size`, description: msg`Text size in the terminal, in pixels.` },
      {
        field: 'terminalShell',
        title: msg`Shell`,
        description: msg`Full path of the shell new terminals start, as listed in /etc/shells, such as /bin/zsh. Leave empty for your login shell.`
      },
      {
        field: 'terminalSuggestions',
        title: msg`Command suggestions`,
        description: msg`While you type, show the last matching command you ran in this project in grey. → accepts it.`
      },
      {
        field: 'terminalCursor',
        title: msg`Cursor shape`,
        description: msg`Programs such as Vim can still change it while they run.`,
        group: msg`Cursor and lines`
      },
      {
        field: 'terminalCursorBlink',
        title: msg`Blinking cursor`,
        description: msg`The cursor blinks in the terminal you type in.`,
        group: msg`Cursor and lines`
      },
      {
        field: 'terminalLineHeight',
        title: msg`Line height`,
        description: msg`The room between lines.`,
        group: msg`Cursor and lines`
      },
      {
        field: 'terminalCopyOnSelect',
        title: msg`Copy on select`,
        description: msg`Selecting text copies it to the clipboard.`,
        group: msg`Mouse and clipboard`
      },
      {
        field: 'terminalRightClickPaste',
        title: msg`Right-click pastes`,
        description: msg`Paste the clipboard with a right click. ⌃-click still opens the menu.`,
        group: msg`Mouse and clipboard`
      },
      {
        field: 'terminalScrollOnInput',
        title: msg`Jump to the bottom when typing`,
        description: msg`Typing while scrolled up scrolls back to the prompt.`,
        group: msg`Mouse and clipboard`
      },
      {
        field: 'terminalOsc52',
        title: msg`Let programs copy to the clipboard`,
        description: msg`Programs such as tmux, Neovim and ones over SSH can set the clipboard (OSC 52). They can never read it.`,
        group: msg`Mouse and clipboard`
      },
      {
        field: 'terminalOptionAsAlt',
        title: msg`Option as Alt`,
        description: msg`Which Option key sends Alt (Meta) to the shell instead of typing special characters.`,
        group: msg`Keyboard and scrolling`,
        macOnly: true
      },
      {
        field: 'terminalScrollSpeed',
        title: msg`Scroll speed`,
        description: msg`How far the mouse wheel or trackpad scrolls.`,
        group: msg`Keyboard and scrolling`
      },
      {
        field: 'terminalFastScrollSpeed',
        title: msg`Fast scroll speed`,
        description: msg`Scroll speed while ⌥ is held.`,
        group: msg`Keyboard and scrolling`
      },
      {
        field: 'terminalScrollback',
        title: msg`Scrollback`,
        description: msg`Lines kept above the screen in each terminal. Applies to new output; more lines use more memory.`,
        group: msg`Keyboard and scrolling`
      },
      {
        field: 'terminalGpu',
        title: msg`GPU acceleration`,
        description: msg`Draw the terminal with WebGL. Auto falls back to the standard renderer when WebGL is unavailable.`,
        group: msg`Rendering`
      },
      {
        field: 'terminalBoldBright',
        title: msg`Bold text in bright colours`,
        description: msg`Show bold text in the bright variant of its colour, as most terminals do.`,
        group: msg`Rendering`
      }
    ],
    component: 'terminal',
    keywords: msg`history suggestions autosuggest clear commands zsh bash copy paste select right click clipboard osc 52 tmux option alt meta scroll speed scrollback gpu webgl renderer bold bright cursor blink block bar underline line height spacing font`
  },
  {
    id: 'simulators',
    label: msg`Simulators`,
    description: msg`iOS simulators and Android emulators for you and your agents.`,
    group: msg`Editing`,
    icon: SmartphoneIcon,
    rows: [
      {
        field: 'agentsUseSimulators',
        title: msg`Agents can use simulators`,
        description: msg`New threads get tools to boot a simulator, launch apps, tap, type, read the screen and take screenshots. The device still opens in its own window.`
      },
      {
        field: 'simulatorsInTopBar',
        title: msg`Open simulator button in the panel toggles`,
        description: msg`The phone button at the right end of the panel toggles. The command palette and Window → Open Simulator… work either way.`
      },
      {
        field: 'simulatorColdBoot',
        title: msg`Cold boot Android emulators`,
        description: msg`Start from a fresh boot instead of the saved quick-boot snapshot. Slower, but fixes an emulator stuck at start.`
      }
    ],
    component: 'simulators',
    keywords: msg`simulators simulator emulators emulator mobile ios iphone ipad android avd virtual device xcode simctl adb sdk boot shut down erase cold boot agents agent-device tools tap screenshot`
  },
  {
    id: 'general',
    label: msg`General`,
    description: msg`Confirmations, quitting and sleep.`,
    group: msg`App`,
    icon: SlidersHorizontalIcon,
    rows: [
      {
        field: 'confirmDeleteThread',
        title: msg`Confirm before deleting a thread`,
        description: msg`Ask before a thread and its sub-threads are removed.`
      },
      {
        field: 'confirmCloseTerminal',
        title: msg`Confirm before closing a busy terminal`,
        description: msg`Ask before closing or killing a terminal whose command is still running.`
      },
      {
        field: 'confirmTrash',
        title: msg`Confirm before moving files to Trash`,
        description: msg`Ask before a file or folder in the Files tree goes to the Trash. Off, Delete and ⌘⌫ act at once.`
      },
      {
        field: 'quitMode',
        title: msg`Quit with ⌘Q`,
        description: msg`Holding ⌘Q for a second keeps a stray press from closing every running thread.`
      },
      {
        field: 'keepAwake',
        title: msg`Keep this Mac awake while agents are working`,
        description: msg`The Mac does not go to sleep while a thread or automation is running. The display may still sleep. A dot on the ⋯ button at the bottom of the activity bar shows when it is held.`
      }
    ],
    component: 'general',
    keywords: msg`confirm quit sleep awake caffeinate coffee trash delete export import file backup copy settings sync json`
  },
  {
    id: 'appearance',
    label: msg`Appearance`,
    description: msg`Colour comes from your theme. Layout, rings and the statusline stay the same in every one.`,
    group: msg`App`,
    icon: PaletteIcon,
    rows: [
      {
        field: 'themeFollowsSystem',
        title: msg`Light or dark`,
        description: msg`System changes with this computer, between the last light and the last dark theme you used.`
      },
      {
        field: 'theme',
        title: msg`Theme`,
        description: msg`Colours for the whole app: panels, editor, chat code and terminal.`,
        stacked: true
      },
      {
        field: 'iconTheme',
        title: msg`Icon theme`,
        description: msg`File and folder icons in the file tree, tabs, quick open and file chips. Install more on the Plugins page.`,
        group: msg`Text and layout`
      },
      {
        field: 'interfaceFontFamily',
        title: msg`Interface font`,
        description: msg`Everything outside code blocks and the terminal.`,
        group: msg`Text and layout`
      },
      {
        field: 'interfaceFontSize',
        title: msg`Interface font size`,
        description: msg`Scales text and spacing across the app.`,
        group: msg`Text and layout`
      },
      {
        field: 'codeFontFamily',
        title: msg`Code font`,
        description: msg`The editor, diffs and code in chat.`,
        group: msg`Text and layout`
      },
      {
        field: 'terminalFontFamily',
        title: msg`Terminal font`,
        description: msg`Same as the code font until you pick another.`,
        group: msg`Text and layout`,
        keywords: msg`terminal typeface`
      },
      {
        field: 'contrast',
        title: msg`Contrast`,
        description: msg`How strongly borders and quiet text stand out, in every theme. System follows Increase contrast in your Mac’s settings.`,
        group: msg`Text and layout`,
        keywords: msg`accessibility borders grey readable`
      },
      {
        field: 'motion',
        title: msg`Motion`,
        description: msg`Reduced stops animations and smooth scrolling. System follows Reduce motion in your Mac’s settings.`,
        group: msg`Text and layout`,
        keywords: msg`accessibility animation`
      },
      {
        field: 'chatCodeWrap',
        title: msg`Wrap long lines in chat code`,
        description: msg`Code in a reply breaks at the edge instead of scrolling sideways.`,
        group: msg`Text and layout`,
        keywords: msg`chat`
      },
      {
        field: 'chatWidth',
        title: msg`Chat width`,
        description: msg`How wide the conversation and composer get.`,
        group: msg`Text and layout`
      },
      {
        field: 'language',
        title: msg`Language`,
        description: msg`The language of menus, settings and messages. System follows your Mac.`,
        group: msg`Text and layout`
      },
      {
        field: 'timeFormat',
        title: msg`Time format`,
        description: msg`How clock times show across the app: threads, snooze, usage resets and automations.`,
        group: msg`Text and layout`
      }
    ],
    component: 'appearance',
    keywords: msg`theme colours colors dark light darker github high contrast modern monokai ocean grove iris ember t3 create add import custom open vsx vs code font typeface typography monospace size width language english german deutsch time format clock 12-hour 24-hour am pm`
  },
  {
    id: 'sidebar',
    label: msg`Sidebar`,
    description: msg`What thread rows show, how the list is grouped and which pages are in it.`,
    group: msg`App`,
    icon: PanelLeftIcon,
    rows: [
      {
        field: 'rowLayout',
        title: msg`Thread rows`,
        description: msg`What each row shows, on up to three lines, with a live preview.`,
        group: msg`Rows`
      },
      {
        field: 'rowSpacing',
        title: msg`Row spacing`,
        description: msg`The room above and below each thread.`,
        group: msg`Rows`
      },
      {
        field: 'threadTimes',
        title: msg`Thread times`,
        description: msg`How the thread list shows when a thread was last active.`,
        group: msg`Rows`,
        keywords: msg`general time clock`
      },
      {
        field: 'projectOrder',
        title: msg`Project order`,
        description: msg`Pinned projects always come first.`,
        group: msg`Threads and projects`,
        keywords: msg`sort manual`
      },
      {
        field: 'threadOrder',
        title: msg`Thread order`,
        description: msg`The order inside a project. Pinned threads always come first.`,
        group: msg`Threads and projects`,
        keywords: msg`sort`
      },
      {
        field: 'threadGrouping',
        title: msg`Group threads by worktree`,
        description: msg`Threads in the same checkout sit under one branch row in the sidebar.`,
        group: msg`Threads and projects`,
        keywords: msg`branch`
      },
      {
        field: 'hoverCard',
        title: msg`Show a card when hovering a thread`,
        description: msg`A small card beside the row with the thread’s details.`,
        group: msg`Hover card`
      },
      {
        field: 'hoverCardLines',
        title: msg`Lines on the card`,
        description: msg`Which details the card shows, and in which order.`,
        group: msg`Hover card`,
        dependsOn: 'hoverCard'
      },
      {
        field: 'sidebarItems',
        title: msg`Pages`,
        description: msg`Which pages sit at the top of the sidebar, and which are under More.`,
        group: msg`Pages`,
        keywords: msg`customize sidebar pin unpin more order`
      }
    ],
    keywords: msg`sidebar rail threads list rows layout`
  },
  {
    id: 'music',
    label: msg`Music`,
    description: msg`The player in the sidebar: where it sits, your own music and the order of the tracks.`,
    group: msg`App`,
    icon: MusicIcon,
    rows: [
      {
        field: 'musicShown',
        title: msg`Show the music player`,
        description: msg`Hiding it stops the music. Nothing plays until you press Play.`
      },
      {
        field: 'musicPlace',
        title: msg`Place in the sidebar`,
        description: msg`Drag the player to one of its three places, or click one.`,
        stacked: true
      }
    ],
    component: 'music',
    keywords: msg`music player song songs track tracks audio lofi lo-fi ambient radio fm folder mp3 flac playlist order reorder shuffle volume sidebar focus`
  },
  {
    id: 'pomodoro',
    label: msg`Pomodoro`,
    description: msg`A timer in the title bar for focused work, with a break after each focus.`,
    group: msg`App`,
    icon: TimerIcon,
    rows: [
      {
        field: 'pomodoroStart',
        title: msg`Start the timer`,
        description: msg`Hidden also takes the timer out of the title bar.`,
        group: msg`Timer`
      },
      {
        field: 'pomodoroFocusMinutes',
        title: msg`Focus`,
        description: msg`How long you work before a break. A change counts from the next focus.`,
        group: msg`Timer`
      },
      {
        field: 'pomodoroBreakMinutes',
        title: msg`Break`,
        description: msg`How long a blurred layer covers Mood Code. Agents keep working behind it.`,
        group: msg`Breaks`
      },
      {
        field: 'pomodoroLongBreak',
        title: msg`Long break`,
        description: msg`A longer rest after several focuses.`,
        group: msg`Breaks`
      },
      {
        field: 'pomodoroLongBreakMinutes',
        title: msg`Long break length`,
        description: msg`How long the long break lasts.`,
        group: msg`Breaks`,
        dependsOn: 'pomodoroLongBreak'
      },
      {
        field: 'pomodoroLongBreakEvery',
        title: msg`Focuses before a long break`,
        description: msg`The breaks between them are normal ones.`,
        group: msg`Breaks`,
        dependsOn: 'pomodoroLongBreak'
      },
      {
        field: 'pomodoroHoldSeconds',
        title: msg`Hold to end a break early`,
        description: msg`How long you hold the button before the break ends.`,
        group: msg`Breaks`
      },
      {
        field: 'pomodoroSound',
        title: msg`Sound when a break ends`,
        description: msg`A soft sound, as loud as your notification sounds.`,
        group: msg`Breaks`
      },
      {
        field: 'pomodoroPausesMusic',
        title: msg`Pause music during breaks`,
        description: msg`The music player stops when a break starts and goes on when you close the break.`,
        group: msg`Breaks`
      }
    ],
    keywords: msg`pomodoro timer focus break rest pause countdown work relax minutes`
  },
  {
    id: 'chat',
    label: msg`Chat`,
    description: msg`Sending, tool calls and the prompt cache in a thread.`,
    group: msg`App`,
    icon: MessageSquareTextIcon,
    rows: [
      { field: 'sendWith', title: msg`Send with`, description: msg`The key that sends a message from the composer.` },
      {
        field: 'enterWhileWorking',
        title: msg`While the agent works, Enter`,
        description: msg`⌥Enter does the other. Sending right away stops the turn that is running. A thread on another computer always queues.`,
        keywords: msg`queue interrupt steer follow-up`
      },
      {
        field: 'openThreadAt',
        title: msg`Open a thread at`,
        description: msg`Where the messages stand when you open it.`,
        keywords: msg`scroll position bottom`
      },
      {
        field: 'toolCalls',
        title: msg`Tool calls`,
        description: msg`Final answers only keeps your prompts and the agent’s last reply of each turn, hiding tool calls and working notes.`
      },
      {
        field: 'cacheCountdown',
        title: msg`Prompt cache countdown`,
        description: msg`In a Claude thread, a timer beside the composer counts down the minutes the prompt cache stays warm after a turn, while replying is cheapest.`,
        group: msg`Prompt cache`,
        groupNote: msg`Claude caches the conversation so each reply costs less. The cache expires a few minutes after a turn ends, and the next message then costs more.`
      }
    ],
    keywords: msg`send enter composer tools transcript cache timer countdown`
  },
  {
    id: 'notifications',
    label: msg`Notifications`,
    description: msg`Which events reach you, and how. Rings show the state each event comes from.`,
    group: msg`App`,
    icon: BellIcon,
    rows: [
      {
        field: 'notifyFinished',
        title: msg`Thread finished`,
        description: msg`A turn ends and the agent waits for your next prompt.`,
        group: msg`Notify me when`
      },
      {
        field: 'notifyNeedsInput',
        title: msg`Needs input`,
        description: msg`An agent asks for your approval or has a question.`,
        group: msg`Notify me when`
      },
      {
        field: 'notifyFailed',
        title: msg`Failed or stopped by an error`,
        description: msg`A turn ends with an error. Stopping a turn yourself never notifies.`,
        group: msg`Notify me when`
      },
      {
        field: 'notifyUsageLimit',
        title: msg`Usage limit reached or resumed`,
        description: msg`A turn stops on a usage limit, and later resumes once the limit resets.`,
        group: msg`Notify me when`
      },
      {
        field: 'notifyTerminalBell',
        title: msg`Terminal bell`,
        description: msg`A terminal you are not looking at rings its bell, as many tools do when a long command ends.`,
        group: msg`Notify me when`
      },
      {
        field: 'notifyOnlyInBackground',
        title: msg`Only when Mood Code is in the background`,
        description: msg`No system notification while the Mood Code window is focused.`,
        group: msg`Quiet rules`
      },
      {
        field: 'notifySkipShownThread',
        title: msg`Not for the thread I’m looking at`,
        description: msg`Skip the thread or terminal shown in the window, even while you are in another app.`,
        group: msg`Quiet rules`
      },
      {
        field: 'notifyToast',
        title: msg`In-app toast`,
        description: msg`Show a toast when a thread you are not looking at finishes or needs you.`,
        group: msg`In the app`
      },
      {
        field: 'dockBadge',
        title: msg`Dock badge`,
        description: msg`The Dock icon shows how many threads need your input.`,
        group: msg`In the app`
      },
      {
        field: 'notifySound',
        title: msg`Sound`,
        description: msg`Plays with each system notification.`,
        group: msg`Sound`
      },
      {
        field: 'notifySoundVolume',
        title: msg`Volume`,
        description: msg`How loud the notification sound plays.`,
        group: msg`Sound`
      }
    ],
    component: 'notifications',
    keywords: msg`notifications notify alerts banner system finished done failed error approval question needs input usage limit terminal bell focus background sound volume test dock badge toast`
  },
  {
    id: 'keybindings',
    label: msg`Keybindings`,
    description: msg`Every command, its shortcut and where it works. A second key after the first makes a two-step shortcut.`,
    group: msg`App`,
    icon: KeyboardIcon,
    rows: [],
    component: 'keybindings',
    keywords: msg`keyboard shortcuts keys hotkeys bindings command palette`
  },
  {
    id: 'voice',
    label: msg`Voice`,
    description: msg`Dictation on this computer: the speech model, the language, the microphone and your own words.`,
    group: msg`App`,
    icon: MicIcon,
    rows: [
      {
        field: 'voiceLanguage',
        title: msg`Language`,
        description: msg`The language you dictate in. Detecting it works, but naming it is faster and more accurate.`
      },
      {
        field: 'voiceRemoveFillers',
        title: msg`Remove filler words`,
        description: msg`Leaves out “um”, “uh” and a short word you stumbled over.`
      },
      {
        field: 'voiceDictionary',
        title: msg`Dictionary`,
        description: msg`Names and terms dictation should spell your way. Project names are in already, except those made of everyday words. Under “Sounds like”, write what it heard instead, separated by commas.`,
        stacked: true
      },
      {
        field: 'voiceMicrophone',
        title: msg`Microphone`,
        description: msg`The input dictation records from. Test shows its level.`
      },
      {
        field: 'voiceSilenceStop',
        title: msg`Stop after silence`,
        description: msg`Dictation stops and transcribes on its own after this much quiet.`
      },
      {
        field: 'voiceAnywhere',
        title: msg`Dictate anywhere`,
        description: msg`Hold one key in any app, speak and let go. The text goes into the input you are in. It works while Mood Code runs, also with its window closed.`,
        group: msg`Dictate anywhere`
      },
      {
        field: 'voiceAnywhereKey',
        title: msg`Key`,
        description: msg`Hold it to talk, let go to paste. Tap it twice to talk hands-free, and once more to end. Any other key pressed while you hold it cancels and types as normal.`,
        group: msg`Dictate anywhere`,
        dependsOn: 'voiceAnywhere'
      },
      {
        field: 'voiceUseGpu',
        title: msg`Use GPU`,
        description: msg`Run Whisper models on the graphics card. Turn off if dictation freezes the computer.`,
        group: msg`Advanced`
      },
      {
        field: 'voiceKeepLoaded',
        title: msg`Keep model loaded`,
        description: msg`How long the speech model stays in memory after dictation, so the next one starts at once.`,
        group: msg`Advanced`
      }
    ],
    component: 'voice',
    keywords: msg`dictate anywhere other apps global key hotkey push to talk hands-free pill paste dictation dictionary words terms spelling filler um microphone whisper parakeet speech model download remove input device test level silence stop gpu memory loaded`
  },
  {
    id: 'services',
    label: msg`Services`,
    description: msg`Outside services Mood Code reads and writes for you.`,
    group: msg`Connections`,
    icon: CableIcon,
    rows: [],
    component: 'services',
    keywords: msg`services connections connect github linear issues api key token sign in signed test disconnect tracker`
  },
  {
    id: 'devices',
    label: msg`Devices`,
    description: msg`The phone remote. It talks to this Mac directly over your network or Tailscale.`,
    group: msg`Connections`,
    icon: MonitorSmartphoneIcon,
    rows: [],
    component: 'devices',
    keywords: msg`devices phone phones mobile remote pair pairing paired qr code scan revoke unpair tailscale lan wifi network port listen address connect connection key reset desktop`
  },
  {
    id: 'environments',
    label: msg`Environments`,
    description: msg`Other computers this Mac runs threads and terminals on.`,
    group: msg`Connections`,
    icon: ServerIcon,
    rows: [],
    component: 'environments',
    keywords: msg`environments environment remote computer mac machine server another desktop pair link code connect ssh offline reconnect rename remove`
  },
  {
    id: 'about',
    label: msg`About`,
    description: msg`The version, updates and where to report a problem.`,
    group: null,
    icon: InfoIcon,
    rows: [
      {
        field: 'autoCheckUpdates',
        title: msg`Automatically check for updates`,
        description: msg`Checks at launch and every 6 hours and downloads a new version in the background. The activity bar shows when it is ready to install.`
      }
    ],
    component: 'about',
    keywords: msg`about version update updates upgrade release releases release notes changelog build commit tauri webview licence licences license licenses github website report issue`
  }
] as const satisfies ReadonlyArray<SettingsSectionDef>

// Settings changed on another page, so no section lists them; the Changed view still does.
export const OTHER_ROWS: ReadonlyArray<SettingsRowDef> = [
  {
    field: 'hiddenTabs',
    title: msg`Hidden panel tabs`,
    description: msg`Tabs you took off the right sidebar’s strip.`
  },
  {
    field: 'scmProviders',
    title: msg`Source control providers`,
    description: msg`The hosts switched on in Source control.`
  },
  {
    field: 'voiceModel',
    title: msg`Speech model`,
    description: msg`The model dictation uses, picked in Voice.`
  },
  {
    field: 'useProjectFormatter',
    title: msg`Use the project’s formatter`,
    description: msg`Whether a formatter the project installed goes first.`
  },
  {
    field: 'disabledFormatters',
    title: msg`Formatters switched off`,
    description: msg`Formatters you turned off on the Plugins page.`
  }
]

// The ids mirror MODELS in src-tauri/src/voice/models.rs.
export const VOICE_MODELS = [
  {
    id: 'whisper-base',
    label: msg`Whisper Base`,
    line: msg`About 100 languages, fastest.`,
    quality: msg`Light`
  },
  {
    id: 'whisper-small',
    label: msg`Whisper Small`,
    line: msg`About 100 languages, more accurate, slower.`,
    quality: msg`Mid`
  },
  {
    id: 'parakeet-tdt-v2',
    label: msg`Parakeet TDT v2`,
    line: msg`English only, fast and accurate.`,
    quality: msg`Mid`
  },
  {
    id: 'whisper-large-v3-turbo',
    label: msg`Whisper Large v3 Turbo`,
    line: msg`About 100 languages, most accurate, needs a fast computer.`,
    quality: msg`Heavy`
  },
  {
    id: 'parakeet-tdt-v3',
    label: msg`Parakeet TDT v3`,
    line: msg`25 European languages, fast and accurate.`,
    quality: msg`Heavy`
  }
] as const

export const DEFAULT_VOICE_MODEL = 'whisper-base'

export const SILENCE_STOP_OPTIONS = [
  { id: 'never', label: msg`Never` },
  { id: '10', label: msg`10 seconds` },
  { id: '30', label: msg`30 seconds` },
  { id: '60', label: msg`1 minute` },
  { id: '120', label: msg`2 minutes` }
] as const

export const KEEP_LOADED_OPTIONS = [
  { id: '5', label: msg`5 minutes` },
  { id: '15', label: msg`15 minutes` },
  { id: '60', label: msg`60 minutes` },
  { id: 'always', label: msg`Always` }
] as const

// Settings that moved to a page: search still finds them and offers the page.
export const PAGE_LINKS = [
  {
    id: 'formatters',
    page: 'plugins',
    label: msg`Formatters`,
    description: msg`Formatters, language servers and linters live on the Plugins page now, one plugin per language. Custom formatters are under Custom there.`,
    keywords: msg`formatters format save prettier biome ruff rustfmt gofmt google-java-format clang-format csharpier swift-format ktlint shfmt rubocop black custom command install download uninstall language server linter eslint`
  }
] as const

// The ring each notification event comes from, as threads and the Inbox show it.
export const NOTIFICATION_RINGS: ReadonlyArray<{ field: SettingsField; ring: RingState }> = [
  { field: 'notifyFinished', ring: 'doneUnread' },
  { field: 'notifyNeedsInput', ring: 'needsYou' },
  { field: 'notifyFailed', ring: 'failed' },
  { field: 'notifyUsageLimit', ring: 'snoozed' },
  { field: 'notifyTerminalBell', ring: 'idle' }
]
