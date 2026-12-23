import { msg } from '@lingui/core/macro'
import type { NamedText } from '@/lib/ipc'

const FILES = import.meta.glob<string>('./skills/*.md', { query: '?raw', import: 'default', eager: true })

export const TEMPLATE_SKILLS = [
  { id: 'read-github', label: msg`Read GitHub` },
  { id: 'brief-a-worker', label: msg`Brief a worker` },
  { id: 'review-a-pull-request', label: msg`Review a pull request` },
  { id: 'reproduce-a-bug', label: msg`Reproduce a bug` },
  { id: 'upgrade-dependencies', label: msg`Upgrade dependencies` },
  { id: 'check-agent-work', label: msg`Check finished agent work` },
  { id: 'tidy-worktrees', label: msg`Tidy worktrees` },
  { id: 'review-for-security', label: msg`Review for security` },
  { id: 'release-readiness', label: msg`Check a release` },
  { id: 'write-release-notes', label: msg`Write release notes` },
  { id: 'explain-a-failed-check', label: msg`Explain a failed check` },
  { id: 'report-a-deploy', label: msg`Report a deploy` },
  { id: 'find-unanswered-questions', label: msg`Find unanswered questions` },
  { id: 'group-feedback', label: msg`Group feedback` },
  { id: 'write-a-bug-report', label: msg`Write a bug report` },
  { id: 'triage-an-issue', label: msg`Triage an issue` },
  { id: 'write-a-project-brief', label: msg`Write a project brief` },
  { id: 'check-the-docs', label: msg`Check the docs` },
  { id: 'write-a-spec', label: msg`Write a spec` },
  { id: 'prune-the-backlog', label: msg`Prune the backlog` },
  { id: 'keep-an-incident-log', label: msg`Keep an incident log` },
  { id: 'hand-over-on-call', label: msg`Hand over on-call` },
  { id: 'find-replies-i-owe', label: msg`Find replies you owe` },
  { id: 'write-standup-notes', label: msg`Write standup notes` },
  { id: 'sort-the-inbox', label: msg`Sort the inbox` },
  { id: 'prepare-a-meeting', label: msg`Prepare a meeting` }
] as const

export type SkillName = (typeof TEMPLATE_SKILLS)[number]['id']

export const skillLabel = (name: string) => TEMPLATE_SKILLS.find((skill) => skill.id === name)?.label ?? name

export const templateSkill = (name: SkillName): NamedText => ({ name, text: FILES[`./skills/${name}.md`] ?? '' })

const DESCRIPTION = /^description:[ \t]*(?:[>|][+-]?[ \t]*$)?(.*(?:\r?\n[ \t]+.*)*)/m

export const skillDescription = (text: string) => {
  const front = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1] ?? ''
  const value = (DESCRIPTION.exec(front)?.[1] ?? '').split(/\s+/).join(' ').trim()
  return value.replace(/^(["'])(.*)\1$/, '$2')
}
