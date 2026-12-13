import { msg } from '@lingui/core/macro'
import type { ScheduleTemplate } from './types'

export const REPEAT_KINDS = [
  { id: 'manual', label: msg`Manual` },
  { id: 'hourly', label: msg`Hourly` },
  { id: 'daily', label: msg`Daily` },
  { id: 'weekdays', label: msg`Weekdays` },
  { id: 'weekly', label: msg`Weekly` },
  { id: 'custom', label: msg`Custom` }
] as const

// The cron day of week: 0 is Sunday.
export const WEEKDAYS = [0, 1, 2, 3, 4, 5, 6] as const

export const DEFAULT_TIME = { hour: 8, minute: 0 }

export const DEFAULT_CRON = '0 9 * * 1-5'

export const PREVIEW_COUNT = 3

export const PREVIEW_REFRESH_MS = 60_000

export const TRANSCRIPT_LIMIT = 40_000

export const HISTORY_LIMIT = 200

export const SYNC_DELAY_MS = 50

// An unanswered approval in a run is denied after this long, so the run ends and later firings are not skipped.
export const APPROVAL_TIMEOUT_MS = 10 * 60_000

export const DRAFT_FILE = 'INSTRUCTIONS.draft.md'

export const SCHEDULE_TABS = [
  { id: 'detail', label: msg`Detail` },
  { id: 'history', label: msg`History` }
] as const

export const MIN_SCHEDULE_CARD_WIDTH = 320

export const MIN_RUN_CARD_WIDTH = 400

export const DEFAULT_RUN_CARD_WIDTH = 520

export const SCHEDULE_TEMPLATES: ReadonlyArray<ScheduleTemplate> = [
  {
    id: 'weekday-repo-audit',
    category: msg`Repo health`,
    name: msg`Weekday repo audit`,
    description: msg`Check dependencies, failing tests and risky open changes.`,
    repeat: { type: 'weekdays', hour: 9, minute: 0 },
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
    category: msg`Release prep`,
    name: msg`Release readiness`,
    description: msg`A release risk summary from the current state.`,
    repeat: { type: 'weekly', weekday: 5, hour: 10, minute: 0 },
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
    category: msg`Recurring review`,
    name: msg`Daily change review`,
    description: msg`Scan the day's commits for correctness, UX and test gaps.`,
    repeat: { type: 'daily', hour: 18, minute: 0 },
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
    category: msg`Maintenance`,
    name: msg`Dependency updates`,
    description: msg`List outdated packages and safe upgrades.`,
    repeat: { type: 'weekly', weekday: 1, hour: 9, minute: 0 },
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
    category: msg`Maintenance`,
    name: msg`Stale branch cleanup`,
    description: msg`List merged or abandoned branches to delete.`,
    repeat: { type: 'weekly', weekday: 1, hour: 9, minute: 30 },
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
    category: msg`Tests`,
    name: msg`Flaky test hunt`,
    description: msg`Run the test suite and report tests that failed intermittently.`,
    repeat: { type: 'daily', hour: 7, minute: 0 },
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
  }
]

export const RECENT_RUNS = 5

export const RECENT_RUNS_DETAIL = 14
