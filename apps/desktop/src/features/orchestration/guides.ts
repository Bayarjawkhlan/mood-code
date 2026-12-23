import { msg } from '@lingui/core/macro'
import { FolderGit2Icon, GitPullRequestIcon, ListOrderedIcon, SplitIcon, UserRoundPenIcon } from 'lucide-react'

export const ORCHESTRATION_GUIDES = [
  {
    id: 'handOff',
    icon: UserRoundPenIcon,
    title: msg`Hand off an active task`,
    description: msg`Give what this agent is doing to another thread, with everything it knows.`,
    prompt: msg`Hand the task you are working on to another thread of this project.

1. Call thread_list with scope project. If a thread there already works on this area, use it. Otherwise plan a new one.
2. Write down the goal, what is done, what you tried that did not work, the files that matter and the next steps. The other agent has not read this chat.
3. Call thread_handoff with that. I get asked before anything is sent.
4. Stop working on it here and tell me which thread has it now.

The task: [describe it, or leave this out to hand off the current one]`
  },
  {
    id: 'otherWorktree',
    icon: FolderGit2Icon,
    title: msg`Hand off to another worktree`,
    description: msg`Move a piece of work into its own copy of the project, so it does not touch this one.`,
    prompt: msg`Move this work into a separate worktree: [describe the work]

1. Call thread_create with workspace own. The sub-thread gets its own git worktree, which starts from the files as they are here now.
2. Put the goal, the files that matter, the limits and how to check the result into the prompt. Ask it to end with thread_report.
3. Do not edit the same files here while it works.
4. When its result arrives, read the changes in its worktree and tell me what it did, what it checked and what is still open. Do not merge anything yourself.`
  },
  {
    id: 'phases',
    icon: ListOrderedIcon,
    title: msg`Run a phased workflow`,
    description: msg`Steps that build on each other, where each one starts only after the last one worked.`,
    prompt: msg`Work on this in phases, one sub-thread each: [describe the goal]

1. Split it into phases where each one needs the result of the one before, for example plan, build, review.
2. Create them all now with thread_create. Give every phase after the first the id of the phase before it in dependsOn, so it starts by itself once that one completed. It then gets that phase’s report and the folder its files are in.
3. Tell each one to end with thread_report: completed only if its checks passed, failed or blocked if not.
4. If a phase fails, the next one stays blocked. Read what went wrong, then fix it and start the blocked one with thread_send, or tell me what you need.
5. Finish with a short summary of each phase.`
  },
  {
    id: 'parallel',
    icon: SplitIcon,
    title: msg`Run independent work in parallel`,
    description: msg`Tasks that do not depend on each other, each in its own worktree at the same time.`,
    prompt: msg`Do these at the same time, one sub-thread each: [list the tasks]

1. Check first that they do not change the same files. Put tasks that do into one sub-thread.
2. Start each one with thread_create and workspace own. Each prompt must make sense alone, because the sub-thread has not read this chat.
3. Go on with work of your own, or end your turn. Results arrive by themselves, so use thread_wait only when you cannot go on without one.
4. Answer questions with thread_reply when you know the answer, and ask me when only I can know it.
5. When all of them reported, compare the results, name conflicts between them and tell me which to merge first.`
  },
  {
    id: 'smallPullRequests',
    icon: GitPullRequestIcon,
    title: msg`Split a large change into smaller pull requests`,
    description: msg`Cut a big branch into parts that people can review one at a time.`,
    prompt: msg`Split this change into pull requests that are easy to review: [name the branch or describe the change]

1. Read the whole diff first. Propose the parts in the order they should merge, with the files of each one, and wait until I agree.
2. Then call thread_create once per part with workspace own. Parts that need an earlier one get its id in dependsOn.
3. Each sub-thread makes a branch with only its part, runs the project’s checks and ends with thread_report. It must not push or open a pull request.
4. When all of them completed, check that the parts together equal the original change.
5. Show me the branches with a title and a description for each, and ask before you push.`
  }
] as const

export type OrchestrationGuide = (typeof ORCHESTRATION_GUIDES)[number]
