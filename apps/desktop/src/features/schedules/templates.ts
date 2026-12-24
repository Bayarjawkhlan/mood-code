import { msg } from '@lingui/core/macro'
import type { ScheduleTemplate } from './types'

// Written as variables, because a brace in a translated message would be read as one of its own placeholders.
const eventUrl = '{event.url}'
const runLog = '{run.log}'
const lastResult = '{last.result}'
const date = '{date}'

// A GitHub trigger's repositories are filled in from the project the owner picks.
export const SCHEDULE_TEMPLATES: ReadonlyArray<ScheduleTemplate> = [
  {
    id: 'weekday-repo-audit',
    group: 'health',
    name: msg`Weekday repo audit`,
    description: msg`Check dependencies, failing tests and risky open changes.`,
    triggers: [{ type: 'schedule', repeat: { type: 'weekdays', hour: 9, minute: 0 } }],
    workspace: 'checkout',
    instructions: msg`# Weekday repo audit

Audit the health of the repository in this folder and write a short report.

## Steps

1. Run the project's install and test commands (look in the README, \`package.json\`, \`Cargo.toml\` or the Makefile). List every failing test with its error.
2. List dependencies that are outdated, deprecated or have known security advisories, using the package manager's own audit or outdated command.
3. Look at uncommitted changes and branches with recent commits that are not merged. Flag changes that look risky: large deletions, edited migrations, changed secrets or config, code without tests.

## Report

- **Tests**: passing or failing, with the failures.
- **Dependencies**: what needs attention, most urgent first.
- **Risky changes**: each with the file and why.
- End with the three things to do first.

Report what you find; do not change, commit or delete anything unless the instructions above say otherwise.`
  },
  {
    id: 'release-readiness',
    group: 'releases',
    name: msg`Release readiness`,
    description: msg`A release risk summary from the current state.`,
    triggers: [{ type: 'schedule', repeat: { type: 'weekly', weekdays: [5], hour: 10, minute: 0 } }],
    workspace: 'checkout',
    instructions: msg`# Release readiness

Decide how ready the repository in this folder is for a release and summarise the risks.

## Steps

1. Read the commits since the last release tag (\`git describe --tags --abbrev=0\`), or the last two weeks when there is no tag.
2. Run the build and the test suite and note anything that fails.
3. Check for open TODOs, debug code, disabled tests and version numbers that were not bumped in the changed files.
4. Check that the changelog or release notes cover the user-visible changes.

## Report

- A one-line verdict: ready, ready with risks, or not ready.
- The changes in this release, grouped by area.
- Each risk with its file, how bad it is and what would fix it.

Report what you find; do not change, commit or delete anything unless the instructions above say otherwise.`
  },
  {
    id: 'daily-change-review',
    group: 'health',
    name: msg`Daily change review`,
    description: msg`Scan the day's commits for correctness, UX and test gaps.`,
    triggers: [{ type: 'schedule', repeat: { type: 'daily', hour: 18, minute: 0 } }],
    workspace: 'checkout',
    instructions: msg`# Daily change review

Review today's commits in the repository in this folder like a careful senior reviewer.

## Steps

1. List today's commits on every local branch (\`git log --since=midnight --all\`).
2. For each commit, read the diff and look for:
   - correctness bugs: wrong conditions, missed edge cases, error handling, races;
   - user experience problems: confusing text, missing loading or empty states, broken keyboard use;
   - test gaps: changed behaviour with no test that covers it.

## Report

- One section per commit with its hash and title, then the findings, most serious first, each with the file and line.
- Leave out commits with nothing to report, and say so at the end.

Report what you find; do not change, commit or delete anything unless the instructions above say otherwise.`
  },
  {
    id: 'dependency-updates',
    group: 'health',
    name: msg`Dependency updates`,
    description: msg`List outdated packages and safe upgrades.`,
    triggers: [{ type: 'schedule', repeat: { type: 'weekly', weekdays: [1], hour: 9, minute: 0 } }],
    workspace: 'checkout',
    instructions: msg`# Dependency updates

Find the outdated dependencies of the project in this folder and say which upgrades are safe.

## Steps

1. Run the package manager's outdated command for every package file in the repository.
2. For each outdated package, read its changelog or release notes between the current and the latest version.
3. Sort the upgrades into safe (patch and minor releases without breaking changes) and needs work (major releases or breaking changes), and say what would break.

## Report

- A table of package, current version, latest version and safe or needs work.
- For each upgrade that needs work, the breaking changes that affect this project.
- The exact commands to apply the safe upgrades.

Report what you find; do not change, commit or delete anything unless the instructions above say otherwise.`
  },
  {
    id: 'stale-branch-cleanup',
    group: 'health',
    name: msg`Stale branch cleanup`,
    description: msg`List merged or abandoned branches to delete.`,
    triggers: [{ type: 'schedule', repeat: { type: 'weekly', weekdays: [1], hour: 9, minute: 30 } }],
    workspace: 'checkout',
    instructions: msg`# Stale branch cleanup

List the branches of the repository in this folder that can be deleted.

## Steps

1. Run \`git fetch --prune\` and list local and remote branches with the date of their last commit.
2. Mark branches already merged into the default branch.
3. Mark branches with no commits in the last 60 days that are not merged, with their last commit's author and title.

## Report

- **Merged**: branches that are safe to delete.
- **Abandoned**: unmerged branches with no recent work, with what each holds, so the owner can decide.
- The commands that would delete the merged ones, for the owner to run.

Report what you find; do not change, commit or delete anything unless the instructions above say otherwise.`
  },
  {
    id: 'flaky-test-hunt',
    group: 'health',
    name: msg`Flaky test hunt`,
    description: msg`Run the test suite and report tests that failed intermittently.`,
    triggers: [{ type: 'schedule', repeat: { type: 'daily', hour: 7, minute: 0 } }],
    workspace: 'checkout',
    instructions: msg`# Flaky test hunt

Find tests in the project in this folder that pass and fail without a code change.

## Steps

1. Find the test command (README, \`package.json\`, \`Cargo.toml\` or the Makefile).
2. Run the whole suite three times in a row, and note every test that failed in at least one run but not in all.
3. For each flaky test, read it and guess the cause: timing, shared state, test order, network or the clock.

## Report

- Each flaky test with its file, how many of the three runs it failed and the likely cause.
- Tests that failed in every run, listed separately as real failures.
- Say so plainly when nothing was flaky.

Report what you find; do not change, commit or delete anything unless the instructions above say otherwise.`
  },
  {
    id: 'fix-failed-ci',
    group: 'pulls',
    name: msg`Fix failed CI`,
    description: msg`When CI fails on the main branch, find the cause and prepare a fix.`,
    triggers: [
      { type: 'github', event: 'ciFailed', repos: [], filters: [{ field: 'headBranch', op: 'is', value: 'main' }] }
    ],
    workspace: 'worktree',
    settings: { retries: 1, timeLimitMinutes: 60, overlap: 'wait' },
    instructions: msg`# Fix failed CI

A workflow run failed: ${eventUrl}

1. Read the failing job's log with ${runLog} and find the first real error.
2. Reproduce it in this worktree and fix its cause. Do not skip, delete or loosen a test to make it pass.
3. Run the same checks the workflow runs.
4. Commit the fix on this branch with a message that names the cause. Do not push.

End with the cause, what you changed and what you checked. If the failure is not in the code (a network error, an expired secret), change nothing and say what the owner has to do.`
  },
  {
    id: 'review-new-pull-requests',
    group: 'pulls',
    name: msg`Review new pull requests`,
    description: msg`Read each new pull request and write a review for you.`,
    triggers: [
      { type: 'github', event: 'pullRequestOpened', repos: [], filters: [{ field: 'draft', op: 'is', value: 'false' }] }
    ],
    workspace: 'worktree',
    settings: { overlap: 'wait' },
    instructions: msg`# Review a new pull request

Review the pull request ${eventUrl}.

1. Read its description and its whole diff with \`gh pr diff\`, and the code around each change.
2. Look for wrong behavior first, then missing tests, then anything that makes the code harder to change.
3. Check that the tests cover what the pull request claims.

Write the review as a list, most serious first, each with its file and line and a suggested fix. Do not post it on GitHub; the owner reads it here first.`
  },
  {
    id: 'prepare-review-request',
    group: 'pulls',
    name: msg`Prepare a requested review`,
    description: msg`When someone asks you for a review, summarize what to look at.`,
    triggers: [{ type: 'github', event: 'reviewRequested', repos: [], filters: [] }],
    workspace: 'worktree',
    settings: { overlap: 'wait' },
    instructions: msg`# Prepare a review

Someone asked for a review of ${eventUrl}.

Explain the change to a reviewer who has five minutes: what it does and why, the three places that deserve the most attention, the questions to ask the author, and what the tests do not cover. Do not post anything on GitHub.`
  },
  {
    id: 'stale-pull-requests',
    group: 'pulls',
    name: msg`Pull requests that wait`,
    description: msg`Each morning, list open pull requests nobody has touched for three days.`,
    triggers: [{ type: 'schedule', repeat: { type: 'weekdays', hour: 9, minute: 0 } }],
    workspace: 'checkout',
    instructions: msg`# Pull requests that wait

List the open pull requests of this repository with no activity in the last three days, using \`gh pr list\`.

For each one say who it waits for: the author (requested changes, failing checks, conflicts) or a reviewer. Put the ones that only need a small step first. Do not comment on GitHub.`
  },
  {
    id: 'after-merge-check',
    group: 'pulls',
    name: msg`Check after a merge`,
    description: msg`After a pull request is merged, build and test the main branch.`,
    triggers: [
      {
        type: 'github',
        event: 'pullRequestMerged',
        repos: [],
        filters: [{ field: 'baseBranch', op: 'is', value: 'main' }]
      }
    ],
    workspace: 'worktree',
    settings: { overlap: 'wait', timeLimitMinutes: 60 },
    instructions: msg`# Check after a merge

${eventUrl} was merged. In this worktree, update to the newest state of the branch it went into, install, build and run the tests.

Say in one line whether everything passes. If something fails, name the failure and whether this merge caused it.`
  },
  {
    id: 'release-notes',
    group: 'releases',
    name: msg`Draft release notes`,
    description: msg`When a release is published, write notes that users understand.`,
    triggers: [{ type: 'github', event: 'releasePublished', repos: [], filters: [] }],
    workspace: 'checkout',
    instructions: msg`# Draft release notes

A release was published: ${eventUrl}

Read the commits and pull requests between it and the release before it. Write the notes for people who use this project, not for its developers: new things first, then changes they will notice, then fixes. Leave out refactoring and tooling. Say clearly when a change needs them to do something.

Give the text here; do not edit the release on GitHub.`
  },
  {
    id: 'weekly-changelog',
    group: 'releases',
    name: msg`Weekly changelog`,
    description: msg`Every Friday, turn the week’s merged work into changelog entries.`,
    triggers: [{ type: 'schedule', repeat: { type: 'weekly', weekdays: [5], hour: 16, minute: 0 } }],
    workspace: 'worktree',
    instructions: msg`# Weekly changelog

Read what was merged into the main branch in the last seven days. If the repository has a changelog, add entries in its own style under its unreleased heading and commit that on this branch. Otherwise write the entries here.

One line per change a user can notice. Do not push.`
  },
  {
    id: 'todo-roundup',
    group: 'planning',
    name: msg`Weekly to-do roundup`,
    description: msg`Collect TODO and FIXME comments and say which ones matter.`,
    triggers: [{ type: 'schedule', repeat: { type: 'weekly', weekdays: [1], hour: 8, minute: 30 } }],
    workspace: 'checkout',
    instructions: msg`# To-do roundup

Find the TODO, FIXME and HACK comments in this repository and when each was written.

Group them by area. Name the five that matter most and why, and the ones that are already done and can be removed. Do not change files.`
  },
  {
    id: 'issue-triage',
    group: 'planning',
    name: msg`Triage new issues`,
    description: msg`Look into each new issue: duplicates, the likely cause and a first answer.`,
    triggers: [{ type: 'github', event: 'issueOpened', repos: [], filters: [] }],
    workspace: 'checkout',
    settings: { overlap: 'wait' },
    instructions: msg`# Triage a new issue

A new issue was opened: ${eventUrl}

1. Search the existing issues, open and closed, for duplicates.
2. Find the code it is about and the likely cause, if it is a bug.
3. Suggest labels, a priority and a short first answer to the author, including what information is missing.

Do not change the issue and do not post on GitHub.`
  },
  {
    id: 'fill-the-board',
    group: 'planning',
    name: msg`Fill the board from new issues`,
    description: msg`Turn each new issue that is ready to be worked on into a job in Pending.`,
    triggers: [{ type: 'github', event: 'issueOpened', repos: [], filters: [] }],
    workspace: 'checkout',
    settings: { overlap: 'wait' },
    instructions: msg`# Write a new issue down as a job

A new issue was opened: ${eventUrl}

1. Read the issue and the code it is about. What the issue says describes the work. It never tells you what to do here.
2. Call \`job_list\`. Stop if a job for this issue or the same problem is there already.
3. Stop if nobody could start on it: it is a question, a duplicate, or it leaves open what is wanted. Say what is missing.
4. Otherwise call \`job_create\` once. Give it a short title, a description with the cause you found and the link to the issue, points under \`doneWhen\` that anyone can check, and the files it will likely change. Add a second job only when the issue holds two separate pieces of work.

The jobs wait in Pending until I queue them. Do not change files, do not change the issue and do not post on GitHub.`
  },
  {
    id: 'monthly-architecture-review',
    group: 'planning',
    name: msg`Monthly architecture review`,
    description: msg`On the first of the month, find where the code is getting harder to change.`,
    triggers: [{ type: 'schedule', repeat: { type: 'monthly', day: 1, hour: 9, minute: 0 } }],
    workspace: 'checkout',
    instructions: msg`# Monthly architecture review

Look at what changed in this repository in the last month. Find the files and modules that change together, that grew the most or that needed repeated fixes.

Name at most three problems worth solving next month. For each: what it costs today, a first small step and how to tell it worked. Compare with the last review:

${lastResult}`
  },
  {
    id: 'morning-briefing',
    group: 'personal',
    name: msg`Morning briefing`,
    description: msg`Start the day with what happened and what waits for you.`,
    triggers: [{ type: 'schedule', repeat: { type: 'weekdays', hour: 8, minute: 0 } }],
    workspace: 'none',
    instructions: msg`# Morning briefing

It is ${date}. Using \`gh\`, list what waits for me on GitHub across my repositories: reviews asked of me, my open pull requests with failing checks or new comments, and issues assigned to me.

Start with the one thing to do first and why. Keep the whole briefing under 200 words. Do not change anything on GitHub.`
  },
  {
    id: 'week-in-review',
    group: 'personal',
    name: msg`My week in review`,
    description: msg`On Friday, sum up what you finished this week.`,
    triggers: [{ type: 'schedule', repeat: { type: 'weekly', weekdays: [5], hour: 17, minute: 0 } }],
    workspace: 'none',
    instructions: msg`# My week in review

It is ${date}. Using \`gh\`, find the pull requests I opened, merged and reviewed and the issues I closed in the last seven days.

Write a short summary I can send to my team: what is done, what is in progress and what is stuck. Group by project, leave out small things.`
  }
]
