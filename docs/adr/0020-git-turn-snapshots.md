# 0020. Roll back threads with git turn snapshots

- Date: 2026-12-10
- Status: Accepted

## Context

Every new thread now starts in its own git worktree (spec `desktop/0067`), and the owner wants a fast way back when a
turn goes wrong: to the thread's start or to any turn, files and conversation together. Mood Code already kept a git
"file checkpoint" of the folder before each prompt (`refs/mood-code/checkpoints/<thread>/<message id>`), restored by
"Revert files too" in Edit from here. Rolling back means picking what records the folder's state per turn and how a
restore applies it. The alternatives were replaying the agent's own edit records backwards (they miss shell commands,
codemods and installs, the cases where a rollback matters most) and only discarding the whole worktree (which throws
away the good turns with the bad).

## Decision

- Before every turn, on any provider, in a worktree or the current checkout, Mood Code commits the folder's full
  state (tracked changes, staged and untracked files that git does not ignore) to a hidden ref
  `refs/mood/<thread id>/turn-<N>`. `turn-0` is the start point. The commit is built through a temporary
  `GIT_INDEX_FILE` (`git add -A`, `write-tree`, `commit-tree` with HEAD as parent, `update-ref`), so the user's index,
  HEAD and branch are never touched.
- Untracked files over 20 MB are left out of the snapshot, the turn says so in the chat, and a restore leaves them
  alone.
- A restore resets the folder's files to the snapshot: changed and deleted files come back, files created since are
  removed, git-ignored files stay. It is refused while a turn runs.
- When a turn ends, the folder is recorded once more as `refs/mood/<thread id>/turn-<N>-end` (since 2026-12-25). What a
  turn changed is the difference between the two, so the user's own edits between turns do not count. A turn without
  an end snapshot is measured to the next turn's start, or to the folder as it is now. The next prompt waits for the end
  snapshot for at most 10 seconds and then goes on without it. A turn is recorded once: what a background subagent
  changes after its turn ended is in no turn's card.
- Snapshots live until the thread or its worktree is deleted.
- These turn snapshots replace the file checkpoints. Checkpoints already taken stay restorable for their prompts and
  are pruned with their thread. A folder that is not a git repository gets no snapshot, as it got no checkpoint.

## Why

- A snapshot of the whole folder catches every change, whatever made it, which edit records cannot.
- Git deduplicates unchanged files, so a turn usually adds kilobytes; the work is the same in a worktree and in the
  current checkout.
- Numbered refs per turn make Roll back to start and rewind to any prompt one lookup each.

## Cost

- Every turn writes git objects and two refs; they show up in `git log --all` and keep objects alive until the thread
  or worktree is deleted.
- Large untracked output outside `.gitignore` still grows `.git` up to the 20 MB per-file limit.
- Non-git folders have no rollback of files; only the conversation can be rewound there.
- A snapshot is of the folder, not of who wrote to it: two threads that work in one folder at the same time count each
  other's edits in their turn cards. Threads in their own worktrees do not.
