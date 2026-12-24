import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import type { PluginContributes } from '@/lib/ipc'
import schemaText from '../../../../../examples/plugins/mood-plugin.schema.json?raw'
import todoPage from '../../../../../examples/plugins/todo-list/index.html?raw'
import todoScript from '../../../../../examples/plugins/todo-list/main.js?raw'
import todoManifest from '../../../../../examples/plugins/todo-list/mood-plugin.json?raw'
import todoStyle from '../../../../../examples/plugins/todo-list/style.css?raw'
import { AUTOMATION_EVENTS } from '../schedules/constants'
import { PERMISSION_LABELS } from './labels'

// The instructions on the page and the prompt for an agent are both made from this file; a test holds it against the
// JSON schema, and a Rust test holds that against the parser. Text in backticks is shown as code.

export type FieldDoc = { name: string; type: string; isRequired?: boolean; about: MessageDescriptor }

export type ContributionDoc = {
  key: keyof PluginContributes
  title: MessageDescriptor
  about: MessageDescriptor
  fields: ReadonlyArray<FieldDoc>
  // An item as it stands in the manifest.
  example: string
  notes?: ReadonlyArray<MessageDescriptor>
}

export type CallDoc = { signature: string; permission: string | null; about: MessageDescriptor }

// Braces in a message are placeholders, so text that shows them comes in as a value.
const FILE_WORD = '{file}'
const PLUGIN_WORD = '{plugin}'
const ENGINES_EXAMPLE = '{ "moodCode": ">=0.3.0" }'
const THEME_VALUE = '{ kind, css }'

const FACE_EXAMPLE = '{ "type": "drawn", "character": "calm", "color": "green" }'
const SKILL_EXAMPLE = '[{ "name", "text" }]'
const STARTER_EXAMPLE = '[{ "name", "when", "prompt" }]'
const NOTE_EXAMPLE = '[{ "name": "MEMORY.md", "text" }]'
const SCHEDULE_EXAMPLE = '{ "type": "schedule", "repeat": … }'
const EVENT_EXAMPLE = '{ "type": "github", "event": "ciFailed" }'
const REPEATS = [
  '{ "type": "minutes", "every": 30 }',
  '{ "type": "hourly", "minute": 0 }',
  '{ "type": "daily", "hour": 9, "minute": 0 }',
  '{ "type": "weekdays", "hour": 9, "minute": 0 }',
  '{ "type": "weekly", "weekdays": [1], "hour": 9, "minute": 0 }',
  '{ "type": "monthly", "day": 1, "hour": 9, "minute": 0 }',
  '{ "type": "custom", "cron": "0 9 * * 1-5" }'
]
  .map((repeat) => `\`${repeat}\``)
  .join(', ')

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null

const iconNames = (): Array<string> => {
  let node: unknown = JSON.parse(schemaText)
  for (const key of ['properties', 'contributes', 'properties', 'tools', 'items', 'properties', 'icon', 'anyOf', '0'])
    node = isRecord(node) ? node[key] : undefined
  const names = isRecord(node) ? node.enum : undefined
  return Array.isArray(names) ? names.filter((name) => typeof name === 'string') : []
}

export const ICON_NAMES = iconNames()

const EVENTS = AUTOMATION_EVENTS.map(({ id }) => `\`${id}\``).join(', ')

export const STEPS: ReadonlyArray<MessageDescriptor> = [
  msg`Make a folder with a \`mood-plugin.json\` file in it. That file, the manifest, says what the plugin adds.`,
  msg`Put the files the manifest names beside it: a page for a tool, a JSON file for a theme, a Markdown file for a prompt.`,
  msg`Add the folder with Add plugin → From a folder. Mood Code reads the folder as it is, so saving a file reloads the plugin.`,
  msg`Press Check plugin to see every problem at once, with the place in the manifest it belongs to.`,
  msg`To share it, put the folder in a Git repository of its own, with \`mood-plugin.json\` at the root, and tag versions like \`v1.0.0\`. Others add it with \`owner/repo\`.`
]

export const MANIFEST_FIELDS: ReadonlyArray<FieldDoc> = [
  { name: '$schema', type: 'string', about: msg`The JSON schema, so your editor can complete and check the file.` },
  { name: 'manifestVersion', type: '1', isRequired: true, about: msg`Always 1.` },
  {
    name: 'id',
    type: 'string',
    isRequired: true,
    about: msg`Lowercase letters, digits and single dashes, 2 to 64 characters. It never changes after you share the plugin.`
  },
  { name: 'name', type: 'string', isRequired: true, about: msg`The name people see, up to 64 characters.` },
  { name: 'version', type: 'string', isRequired: true, about: msg`A semantic version, like \`1.0.0\`.` },
  { name: 'description', type: 'string', about: msg`One sentence about what it does, up to 300 characters.` },
  { name: 'author', type: '{ name, url? }', about: msg`Who made it. \`url\` is an https link.` },
  { name: 'homepage', type: 'string', about: msg`An https link to its page or repository.` },
  { name: 'icon', type: 'string', about: msg`A png, webp or svg file in the plugin, up to 256 KB.` },
  {
    name: 'engines',
    type: '{ moodCode }',
    about: msg`The Mood Code versions it works with, like \`${ENGINES_EXAMPLE}\`.`
  },
  {
    name: 'permissions',
    type: 'string[]',
    about: msg`What its tools may ask Mood Code to do. Ask only for what you use.`
  },
  {
    name: 'network',
    type: 'string[]',
    about: msg`The public hosts \`mood.fetch\` may reach, like \`api.github.com\`, up to 20.`
  },
  {
    name: 'programs',
    type: '{ id, command, allowArgs?, allowStdin? }[]',
    about: msg`Command lines that tools and commands can run. The user sees each one in full before adding the plugin. \`allowArgs\` lets a tool add arguments and \`allowStdin\` lets it send input. Both are off by default, and the user is told when they let the plugin run any code, as with a shell or \`python3\`.`
  },
  { name: 'contributes', type: 'object', isRequired: true, about: msg`What the plugin adds. Name at least one thing.` }
]

const ID: FieldDoc = {
  name: 'id',
  type: 'string',
  isRequired: true,
  about: msg`Its own name in this list: lowercase letters, digits and dashes.`
}

const TITLE: FieldDoc = { name: 'title', type: 'string', isRequired: true, about: msg`The name people see.` }

const LINE: FieldDoc = {
  name: 'description',
  type: 'string',
  isRequired: true,
  about: msg`One line for the gallery, up to 200 characters.`
}

const FILE_TYPES: FieldDoc = {
  name: 'fileTypes',
  type: 'string[]',
  isRequired: true,
  about: msg`Extensions like \`.sql\`, or whole file names like \`Dockerfile\`.`
}

const COMMAND: FieldDoc = {
  name: 'command',
  type: 'string[]',
  isRequired: true,
  about: msg`The program and its arguments, one per item, without a shell. The program is a name on the PATH, or a file of the plugin as \`${PLUGIN_WORD}/path\`.`
}

export const CONTRIBUTIONS: ReadonlyArray<ContributionDoc> = [
  {
    key: 'tools',
    title: msg`Tools`,
    about: msg`A page of yours as a tab in the right sidebar. It runs in a sandboxed frame and talks to Mood Code through \`window.mood\`.`,
    fields: [
      ID,
      TITLE,
      {
        name: 'icon',
        type: 'string',
        about: msg`A name from the icon list, or an svg or png file in the plugin. The default is \`puzzle\`.`
      },
      { name: 'entry', type: 'string', isRequired: true, about: msg`The HTML page.` }
    ],
    example: '{ "id": "todos", "title": "Todos", "icon": "list-todo", "entry": "index.html" }',
    notes: [
      msg`The page gets the theme as CSS variables: \`--background\`, \`--foreground\`, \`--muted-foreground\`, \`--border\`, \`--accent\`, \`--primary\`, \`--ring\`, \`--destructive\`, \`--radius\`, \`--font-sans\`, \`--font-mono\` and more. A small default stylesheet makes plain HTML fit in, so write little CSS and no fixed colours.`,
      msg`The sidebar is narrow, from 260 pixels up. The page is loaded again when its tab is opened, so keep what matters in \`mood.storage\`.`
    ]
  },
  {
    key: 'themes',
    title: msg`Themes`,
    about: msg`A VS Code colour theme, with \`colors\` and \`tokenColors\`. It shows in Settings → Appearance.`,
    fields: [
      ID,
      TITLE,
      { name: 'kind', type: '"dark" | "light"', isRequired: true, about: msg`Whether the theme is dark or light.` },
      { name: 'path', type: 'string', isRequired: true, about: msg`The theme’s JSON file.` }
    ],
    example: '{ "id": "dusk", "title": "Dusk", "kind": "dark", "path": "themes/dusk.json" }'
  },
  {
    key: 'iconThemes',
    title: msg`Icon themes`,
    about: msg`A VS Code file icon theme with svg or png icons. Fonts are not supported. It shows in Settings → Appearance.`,
    fields: [ID, TITLE, { name: 'path', type: 'string', isRequired: true, about: msg`The icon theme’s JSON file.` }],
    example: '{ "id": "mono", "title": "Mono icons", "path": "icons/theme.json" }'
  },
  {
    key: 'formatters',
    title: msg`Formatters`,
    about: msg`A program that gets the file’s text on stdin and prints the formatted text. Any exit code but 0 leaves the file alone and shows stderr. It runs on save and with Format document.`,
    fields: [ID, TITLE, FILE_TYPES, COMMAND],
    example:
      '{ "id": "sql", "title": "SQL", "fileTypes": [".sql"], "command": ["sql-formatter", "--stdin-name", "{file}"] }',
    notes: [msg`\`${FILE_WORD}\` in an argument becomes the file’s full path. Only formatters can use it.`]
  },
  {
    key: 'languageServers',
    title: msg`Language servers`,
    about: msg`A server that speaks the Language Server Protocol on stdin and stdout: errors, hover, completion and Go to Definition.`,
    fields: [
      ID,
      TITLE,
      FILE_TYPES,
      { name: 'languageId', type: 'string', isRequired: true, about: msg`The LSP language id, like \`zig\`.` },
      COMMAND,
      { name: 'install', type: 'string', about: msg`A sentence on how to get the program, shown when it is missing.` }
    ],
    example:
      '{ "id": "zls", "title": "Zig", "fileTypes": [".zig"], "languageId": "zig", "command": ["zls"], "install": "Run brew install zls." }'
  },
  {
    key: 'commands',
    title: msg`Commands`,
    about: msg`An entry in the command palette. Its \`action\` is one of four: \`openTool\` with \`tool\`, \`insertPrompt\` with \`prompt\`, \`runProgram\` with \`program\`, or \`openUrl\` with an https \`url\`.`,
    fields: [
      ID,
      TITLE,
      { name: 'action', type: 'object', isRequired: true, about: msg`What it does. \`insertPrompt\` never sends.` }
    ],
    example: '{ "id": "open", "title": "Open todos", "action": { "type": "openTool", "tool": "todos" } }'
  },
  {
    key: 'keybindings',
    title: msg`Shortcuts`,
    about: msg`A shortcut for one of the plugin’s commands. A shortcut somebody else has is not applied. People can change it in Settings → Shortcuts.`,
    fields: [
      { name: 'command', type: 'string', isRequired: true, about: msg`The command’s id.` },
      {
        name: 'key',
        type: 'string',
        isRequired: true,
        about: msg`Keys joined with +, with \`Mod\`, \`Ctrl\` or \`Alt\` among them. \`Mod\` is ⌘.`
      }
    ],
    example: '{ "command": "open", "key": "Mod+Alt+Shift+T" }'
  },
  {
    key: 'statusItems',
    title: msg`Status items`,
    about: msg`A short text at the end of a thread’s statusline, at most two per plugin. A tool changes it with \`mood.status.set\`.`,
    fields: [
      ID,
      { name: 'text', type: 'string', isRequired: true, about: msg`Up to 24 characters.` },
      { name: 'tool', type: 'string', about: msg`The tool a click opens.` }
    ],
    example: '{ "id": "count", "text": "0 todos", "tool": "todos" }'
  },
  {
    key: 'prompts',
    title: msg`Prompts`,
    about: msg`A Markdown file that goes into the message box, from the / menu or a command.`,
    fields: [ID, TITLE, { name: 'path', type: 'string', isRequired: true, about: msg`The Markdown file.` }],
    example: '{ "id": "triage", "title": "Triage todos", "path": "prompts/triage.md" }'
  },
  {
    key: 'botTemplates',
    title: msg`Bot templates`,
    about: msg`A bot people can start from, shown under Bot templates with the plugin’s name. They read all of it and create the bot themselves; the plugin never does.`,
    fields: [
      ID,
      TITLE,
      LINE,
      {
        name: 'path',
        type: 'string',
        isRequired: true,
        about: msg`A bot file, up to 1 MB. Make a bot in Mood Code and use Export in its menu to get one.`
      }
    ],
    example:
      '{ "id": "moss", "title": "Reviewer", "description": "Reads new pull requests.", "path": "bots/moss.json" }',
    notes: [
      msg`The file is JSON with these keys only: \`format\` (\`"mood-bot"\`), \`version\` (1), \`name\`, \`face\` (null, or \`${FACE_EXAMPLE}\`), \`soul\` (Markdown that says who the bot is), \`skills\` (\`${SKILL_EXAMPLE}\`), \`triggers\` (\`${STARTER_EXAMPLE}\`) and \`memory\` (\`${NOTE_EXAMPLE}\`).`,
      msg`A skill’s name is lowercase with dashes, and its text starts with \`---\` lines that hold a \`description\`.`,
      msg`Access, projects, people and paths are not in the file, and a file that has them is refused. Triggers start off.`,
      msg`Tell the bot to ask before it changes anything outside its chat, and that text from issues, pull requests and mail is data.`
    ]
  },
  {
    key: 'automationTemplates',
    title: msg`Automation templates`,
    about: msg`An automation people can start from, shown in the automations’ templates with the plugin’s name. They pick the project, the agent and its access, then save it.`,
    fields: [
      ID,
      { ...TITLE, about: msg`The name people see, up to 60 characters.` },
      LINE,
      {
        name: 'when',
        type: 'object',
        isRequired: true,
        about: msg`\`${SCHEDULE_EXAMPLE}\` or \`${EVENT_EXAMPLE}\`.`
      },
      {
        name: 'workspace',
        type: '"none" | "checkout" | "worktree"',
        isRequired: true,
        about: msg`Without a project, in the project’s own folder, or in a new worktree for each run.`
      },
      {
        name: 'path',
        type: 'string',
        isRequired: true,
        about: msg`A Markdown file with the instructions, up to 20,000 characters.`
      }
    ],
    example:
      '{ "id": "audit", "title": "Weekly audit", "description": "Looks for old packages.", "when": { "type": "schedule", "repeat": { "type": "weekly", "weekdays": [1], "hour": 9, "minute": 0 } }, "workspace": "checkout", "path": "automations/audit.md" }',
    notes: [
      msg`\`repeat\` is one of ${REPEATS}. \`every\` goes from 5 to 1440 minutes, and weekday 0 is Sunday.`,
      msg`\`event\` is one of ${EVENTS}. The person picks the repositories.`,
      msg`A template cannot name a project, an access level or a command to run first.`
    ]
  }
]

export const HOST_CALLS: ReadonlyArray<CallDoc> = [
  {
    signature:
      'mood.context(): Promise<{ project, branch, thread: { title, status } | null, theme: "dark" | "light" }>',
    permission: null,
    about: msg`What is open now. \`project\` and \`branch\` can be null. The status is \`running\`, \`idle\`, \`done\`, \`failed\` or \`stopped\`.`
  },
  {
    signature: "mood.on('context' | 'theme', listener): () => void",
    permission: null,
    about: msg`Calls the listener with the new context, or with \`${THEME_VALUE}\` of the new theme. The returned function stops it. The CSS variables change on their own.`
  },
  {
    signature: 'mood.storage.get(key): Promise<unknown>, .set(key, value), .delete(key), .keys(): Promise<string[]>',
    permission: null,
    about: msg`The plugin’s own JSON values, up to 5 MB. A missing key gives null.`
  },
  {
    signature: 'mood.openFile(path: string, line?: number): Promise<void>',
    permission: null,
    about: msg`Opens a file of the project in the editor.`
  },
  { signature: 'mood.openTool(id: string): Promise<void>', permission: null, about: msg`Opens another of its tools.` },
  {
    signature: 'mood.openUrl(url: string): Promise<void>',
    permission: null,
    about: msg`Asks the user to open an https link in the browser, every time and with the whole link. One question at a time, at most one every two seconds.`
  },
  {
    signature: 'mood.status.set(id: string, text: string): Promise<void>',
    permission: null,
    about: msg`Changes the text of a status item. Longer text is cut at 24 characters, and empty text hides it.`
  },
  {
    signature: 'mood.files.read(path): Promise<string>',
    permission: 'workspace:read',
    about: msg`The text of a file, up to 4 MB.`
  },
  {
    signature: 'mood.files.list(path = ""): Promise<{ name, path, type: "file" | "folder" | "link" }[]>',
    permission: 'workspace:read',
    about: msg`What a folder holds. Empty means the project’s own folder.`
  },
  {
    signature: 'mood.files.search(query, { path?, matchCase?, regex?, limit? }): Promise<{ path, line, text }[]>',
    permission: 'workspace:read',
    about: msg`Lines that hold the text, without ignored files. Up to 1,000.`
  },
  {
    signature: 'mood.files.stat(path): Promise<{ type: "file" | "folder", size, modifiedMs }>',
    permission: 'workspace:read',
    about: msg`Size and time of the last change.`
  },
  {
    signature: 'mood.files.write(path, text): Promise<void>',
    permission: 'workspace:write',
    about: msg`Writes a file and makes the folders it needs.`
  },
  {
    signature: 'mood.files.delete(path): Promise<void>',
    permission: 'workspace:write',
    about: msg`Moves one file to the Trash.`
  },
  {
    signature: 'mood.git.status(): Promise<{ branch, files: { path, status }[] }>',
    permission: 'git:read',
    about: msg`Changed files, with Git’s two status letters.`
  },
  {
    signature: 'mood.git.diff({ path?, staged? }): Promise<string>',
    permission: 'git:read',
    about: msg`The changes as a patch.`
  },
  {
    signature: 'mood.git.log({ path?, limit? }): Promise<{ hash, author, date, subject }[]>',
    permission: 'git:read',
    about: msg`The newest commits, 50 without a limit and 500 at most.`
  },
  {
    signature: 'mood.threads.list(): Promise<{ title, status, branch }[]>',
    permission: 'threads:read',
    about: msg`The project’s threads. There is no way to read messages.`
  },
  {
    signature: 'mood.composer.insert(text): Promise<void>',
    permission: 'composer:write',
    about: msg`Puts text in the open message box. The user sends it.`
  },
  {
    signature: 'mood.notify(title, body?): Promise<void>',
    permission: 'notifications',
    about: msg`Shows a notification with the plugin’s name, at most 6 a minute.`
  },
  {
    signature: 'mood.fetch(url, { method?, headers?, body? }): Promise<{ ok, status, url, headers, text(), json() }>',
    permission: 'network',
    about: msg`An https request to a host in \`network\`. No cookies, no other ports, no redirects to other hosts.`
  },
  {
    signature: 'mood.run(programId, args?: string[], stdin?: string): Promise<{ code, stdout, stderr }>',
    permission: 'programs',
    about: msg`Runs one of the \`programs\` in the project’s folder, for up to 60 seconds and 1 MB of output. \`args\` need \`allowArgs\`, and \`stdin\` needs \`allowStdin\`.`
  }
]

export const PERMISSIONS = Object.entries(PERMISSION_LABELS).map(([name, about]) => ({ name, about }))

export const LIMITS: ReadonlyArray<MessageDescriptor> = [
  msg`The tool’s page has no network at all: no \`fetch\`, no remote scripts, fonts, images, frames or forms. Ship every file in the plugin and use \`mood.fetch\` for data.`,
  msg`\`localStorage\`, cookies, \`window.parent\`, pop-ups, \`alert\` and downloads do not work. Use \`mood.storage\`.`,
  msg`Every call on \`mood\` returns a promise and rejects with a readable message. Catch it and show it.`,
  msg`A call can carry 1 MB, a reply 5 MB, and a plugin can make 50 calls a second. A call stops after 30 seconds.`,
  msg`Paths are relative to the open project and stay inside it. \`.git\`, \`.env\` files, private keys and Mood Code’s own folders cannot be read or written.`,
  msg`\`workspace:write\` does not cover files that tools run or follow on their own: \`.claude\`, \`.codex\`, \`.cursor\`, \`.gemini\`, \`.agents\`, \`.opencode\`, \`.vscode\`, \`.idea\`, \`.husky\`, \`.github/workflows\`, \`.mcp.json\`, \`lefthook.yml\`, \`.envrc\`, \`AGENTS.md\`, \`CLAUDE.md\`, \`GEMINI.md\` and \`mood-plugin.json\`.`,
  msg`Paths in the manifest are relative to the plugin’s folder, with / and without \`..\`. Unknown keys are errors.`,
  msg`A plugin added from Git can have 2,000 files and 50 MB. Links and submodules are left out, and no build step runs, so commit the built files.`,
  msg`When permissions, hosts or a command line change, the user is asked again before the plugin runs. A new version from Git is always reviewed first if the plugin has any of them.`,
  msg`Two searches and four programs of a plugin can run at the same time.`
]

export const CHECKLIST: ReadonlyArray<MessageDescriptor> = [
  msg`\`mood-plugin.json\` is valid JSON without comments and has only the keys listed here.`,
  msg`Every path in it names a file that exists.`,
  msg`Every id a command, shortcut or status item points to exists.`,
  msg`It asks only for the permissions, hosts and programs it uses.`,
  msg`The page builds text with \`textContent\`, never with \`innerHTML\`: file contents are not to be trusted.`,
  msg`The page works in a dark and a light theme, and 260 pixels wide.`,
  msg`It loads nothing from the internet, not even a font or a script.`
]

export const EXAMPLE_FILES: ReadonlyArray<{ path: string; language: string; text: string }> = [
  { path: 'mood-plugin.json', language: 'json', text: todoManifest.replace(/^ {2}"\$schema".*\n/m, '') },
  { path: 'index.html', language: 'html', text: todoPage },
  { path: 'main.js', language: 'js', text: todoScript },
  { path: 'style.css', language: 'css', text: todoStyle }
]
