import type { Command, CommandResult, GitBranchView, GitFileView, ProtocolError } from '@mood-code/protocol'

type Answer = { result: CommandResult } | { error: ProtocolError }

type GitCommand = Extract<
  Command,
  {
    type:
      | 'gitStatus'
      | 'gitDiff'
      | 'gitBranches'
      | 'gitGenerateMessage'
      | 'gitCommit'
      | 'gitPush'
      | 'gitDiscard'
      | 'gitSwitchBranch'
  }
>

const HOUR = 3_600_000

const PATCHES: Record<string, string> = {
  'src/features/chat/composer.tsx': `@@ -12,7 +12,9 @@ import { Txt } from '@/components/text'
 export function Composer({ placeholder, onSend }: Props) {
   const theme = useTheme()
-  const [text, setText] = useState('')
+  const [text, setText] = useState(draft ?? '')
+  // Keeps the draft when the thread changes.
+  useEffect(() => saveDraft(text), [text])
   return (
     <View style={{ padding: 12 }}>
       <TextInput value={text} onChangeText={setText} placeholder={placeholder} />`,
  'src/lib/drafts.ts': `@@ -0,0 +1,8 @@
+const drafts = new Map<string, string>()
+
+export function saveDraft(threadId: string, text: string) {
+  if (text === '') drafts.delete(threadId)
+  else drafts.set(threadId, text)
+}
+
+export const draftOf = (threadId: string) => drafts.get(threadId)`,
  'README.md': `@@ -3,4 +3,4 @@
 An agent harness, a code editor and a terminal in one window.

-Run it with \`pnpm dev\`.
+Run it with \`pnpm desktop\`.`
}

const START_FILES: GitFileView[] = [
  { path: 'src/features/chat/composer.tsx', change: 'modified', staged: false, added: 3, removed: 1 },
  { path: 'src/lib/drafts.ts', change: 'untracked', staged: false, added: 8, removed: 0 },
  { path: 'README.md', change: 'modified', staged: true, added: 1, removed: 1 },
  { path: 'assets/icon.png', change: 'modified', staged: false, added: null, removed: null }
]

let files = START_FILES.map((file) => ({ ...file }))
let branch = 'feat/drafts'
let ahead = 2
let upstream: string | null = 'origin/feat/drafts'
let commits = 0

const branches = (): GitBranchView[] => {
  const now = Date.now()
  return [
    { name: branch, isRemote: false, isCurrent: true, ahead, behind: 0, committedAt: now - HOUR },
    ...['main', 'fix/terminal-resize', 'feat/drafts']
      .filter((name) => name !== branch)
      .map((name, at) => ({
        name,
        isRemote: false,
        isCurrent: false,
        ahead: 0,
        behind: 0,
        committedAt: now - (at + 2) * 24 * HOUR
      })),
    { name: 'origin/main', isRemote: true, isCurrent: false, ahead: 0, behind: 0, committedAt: now - 2 * 24 * HOUR }
  ]
}

const refuse = (message: string): Answer => ({ error: { code: 'invalidState', message, retryable: false } })

export function answerGit(command: GitCommand, running: boolean): Answer {
  const mutating = command.type !== 'gitStatus' && command.type !== 'gitDiff' && command.type !== 'gitBranches'
  if (mutating && command.type !== 'gitGenerateMessage' && running) {
    return refuse('An agent is working in this folder. Wait for its turn to end.')
  }
  switch (command.type) {
    case 'gitStatus':
      return {
        result: {
          type: 'gitStatus',
          status: {
            isRepo: true,
            branch,
            upstream,
            remote: 'origin',
            defaultBranch: 'main',
            ahead,
            behind: 0,
            worktree: false,
            files,
            omitted: 0
          }
        }
      }
    case 'gitDiff': {
      const file = files.find((candidate) => candidate.path === command.path)
      if (!file) return { error: { code: 'notFound', message: `${command.path} has no changes.`, retryable: false } }
      if (file.added === null)
        return { result: { type: 'gitDiff', path: file.path, patch: null, binary: true, truncated: false } }
      return {
        result: { type: 'gitDiff', path: file.path, patch: PATCHES[file.path] ?? '', binary: false, truncated: false }
      }
    }
    case 'gitBranches':
      return { result: { type: 'gitBranches', current: branch, defaultBranch: 'main', branches: branches() } }
    case 'gitGenerateMessage':
      return { result: { type: 'gitGenerateMessage', message: 'feat(chat): keep the composer draft per thread' } }
    case 'gitCommit': {
      if (files.length === 0) return refuse('Nothing to commit: the working tree is clean.')
      const chosen = command.paths ? new Set(command.paths) : null
      const message = command.message.trim() || 'feat(chat): keep the composer draft per thread'
      files = chosen ? files.filter((file) => !chosen.has(file.path)) : []
      commits += 1
      ahead += 1
      const hash = `c0ffee${commits}`
      if (command.plan === 'commit') return { result: { type: 'gitCommit', hash, summary: message, push: null } }
      const setUpstream = upstream === null
      upstream = `origin/${branch}`
      ahead = 0
      const pullRequestUrl = command.plan === 'createPr' ? 'https://github.com/acme/mood-code/pull/142' : null
      return {
        result: {
          type: 'gitCommit',
          hash,
          summary: message,
          push: { remote: 'origin', branch, setUpstream, pullRequestUrl }
        }
      }
    }
    case 'gitPush': {
      const setUpstream = upstream === null
      upstream = `origin/${branch}`
      ahead = 0
      const pullRequestUrl = command.createPr ? 'https://github.com/acme/mood-code/pull/142' : null
      return { result: { type: 'gitPush', push: { remote: 'origin', branch, setUpstream, pullRequestUrl } } }
    }
    case 'gitDiscard':
      files = files.filter((file) => file.path !== command.path)
      return { result: { type: 'gitDiscard' } }
    case 'gitSwitchBranch':
      if (command.branch !== branch) {
        branch = command.branch.replace(/^origin\//, '')
        upstream = branch === 'main' ? 'origin/main' : null
        ahead = 0
      }
      return { result: { type: 'gitSwitchBranch' } }
  }
}
