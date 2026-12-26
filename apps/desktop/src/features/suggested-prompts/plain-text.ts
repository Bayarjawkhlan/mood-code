import { withoutHidden } from '@mood-code/protocol/hidden'

export const cleaned = (text: string) => withoutHidden(text).replace(/\r\n/g, '\n').trim()

// Two texts that differ only in case, spacing or a final mark are the same prompt.
export const sameKey = (text: string) => {
  let end = text.length
  // A pattern tied to the end would start again at every mark of a long pasted log.
  while (end > 0 && /[\s.!?…]/.test(text.charAt(end - 1))) end -= 1
  return text.slice(0, end).toLowerCase().replace(/\s+/g, ' ').trim()
}

const SHELL_COMMANDS = new Set(
  (
    'adb apt apt-get awk aws az bash brew bun bunx bundle cargo cat cd chmod chown claude cmake code codex cp curl dart ' +
    'defaults deno docker dotnet eas echo eslint export firebase flutter fly gcloud gem gh git gradle grep helm heroku ' +
    'java kill killall kubectl launchctl ln ls mkdir mv mvn mysql netlify node npm npx nvm openssl osascript oxlint php ' +
    'pip pip3 pkill pnpm pod poetry prettier prisma ps psql pytest python python3 rg rm rsync ruby rustc rustup scp sed ' +
    'sh source ssh sudo supabase swift systemctl tar terraform touch tsc uv vercel vite vitest wget xcodebuild xcrun yarn zsh'
  ).split(' ')
)

// Tested on every line of a reply, so none may start over inside a long run of the same characters.
const CODE_LINES = [
  // Shell
  /^[$%❯➜]\s/,
  /^(?:~\/|\.{1,2}\/|\/[\w.-]+\/)\S/,
  /^[A-Z_][A-Z0-9_]*=\S/,
  /\\$/,
  /\s(?:&&|\|\|)\s|\s\|\s+[a-z]+\b/,
  /^[a-z][\w.-]*(?:\s+[\w./:@-]+)?\s+--?[a-z]/,
  /^go\s+(?:run|build|test|mod|get|install|vet|fmt)\b/,
  /^make(?:\s+(?!it\b|sure\b)[\w:-]+)?$/,
  // Programs, markup and data
  /[;{}]$/,
  /^[[{]\s*(?:["'{[\]}]|$)/,
  /^(?:export\s+)?(?:default\s+)?(?:const|let|var|type|interface|enum|struct|class)\s+\w.*[={]/,
  /^(?:export\s+)?(?:pub\s+)?(?:async\s+)?(?:def|fn|func|function|class)\s+\w+\s*[(:<{]/,
  /^import\s(?:[\w*{},\s]+\sfrom\s)?\s*['"]/,
  /^from\s+\S+\s+import\s/,
  /^(?:import|package|using)\s+[\w.]+;?$/,
  /^return\b.*[;()]/,
  /^(?:\/\/|\/\*|\*\/|#!|#include\b|<!--|-- )/,
  /^<[/!?]?[a-z][^>]*>/i,
  /^[\w$.[\]]+\s*(?:[-+*/|&:]?=)\s*\S/,
  /^[\w$.]+\([^)]*\)[;,]?$/,
  /^@\w+(?:\(|$)/,
  /^(?:SELECT|INSERT INTO|UPDATE|DELETE FROM|CREATE|ALTER|DROP)\s/,
  // Diffs
  /^(?:diff --git |index [0-9a-f]{7}|@@ |--- \S)/,
  /^\+/,
  /^-[^\s-]/,
  // Errors, logs, tables and other output
  /^(?:Traceback|Uncaught|Caused by:|npm ERR|panic)/,
  /^[\w.]*(?:error|exception|warning|fatal|fehler)(?:\[\w+\]|\s+\w*\d)?:/i,
  /^\S+: .*(?:command not found|no such file or directory|permission denied|cannot find)/i,
  /^at\s+\S.*:\d+/,
  /^File ".*", line \d+/,
  /\.\w{1,10}:\d+:\d/,
  /^\[?\d{4}-\d\d-\d\d[T ]\d\d:\d\d/,
  /^\d\d:\d\d:\d\d\b/,
  /^\[?(?:INFO|WARN|ERROR|DEBUG|TRACE)\b/,
  /[├└│┌┐─]/,
  /^\|.*\|$/,
  /^[✓✔✗✘×✅❌]/,
  /\S {3,}\S/
]

const CONFIG_LINE = /^(?:- )?[a-z_][\w.-]*:(?:\s|$)/

const isCodeLine = (line: string) =>
  SHELL_COMMANDS.has(line.split(/\s/, 1)[0] ?? '') || CODE_LINES.some((pattern) => pattern.test(line))

export const isJson = (text: string) => {
  if (!/^[[{]/.test(text)) return false
  try {
    JSON.parse(text)
    return true
  } catch {
    // Cut off or not quite JSON is still no message.
    return /^[[{]\s*["'{[\]}]/.test(text)
  }
}

// Words somebody could send, and not code, a command, data or a program's output.
export const isPlainWords = (text: string) => {
  if (!/[\p{L}\p{N}]/u.test(text) || isJson(text)) return false
  const lines = text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '')
  return !lines.some(isCodeLine) && !lines.every((line) => CONFIG_LINE.test(line))
}

const SENTENCE_SIGNS = [
  /^\p{Lu}\S*\s+\S+\s+\S/u,
  /\s\S*[\p{L}\p{N}][.!?…]["”“)]?$/u,
  /(?<!\S)(?:the|an|and|please|this|that|my|your|is|are|should|der|die|das|den|und|bitte|ein|eine|einen|nicht|ist)(?![^\s,.!?:;])/i,
  // `touch a b` has no article in it.
  /\sa\s+[a-z]{3,}/
]

export const hasSentence = (text: string) =>
  text.split('\n').some((line) => SENTENCE_SIGNS.some((sign) => sign.test(line.trim())))

// `/compact` is something to say to an agent; `src/main.ts` is not.
export const isPath = (text: string) => !/\s/.test(text) && /[\\/.]\w/.test(text) && !/^\/[\w:-]+$/.test(text)
