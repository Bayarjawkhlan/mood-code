---
name: tidy-worktrees
description: Decide which worktrees and branches are safe to remove, and prove it before asking.
---

# Tidying worktrees

Removing a worktree can delete the only copy of someone's work. A worktree is safe only when every point below is true.

## Safe to remove

1. `git -C <worktree> status --porcelain --ignored=no` prints nothing.
2. Its commits are on the default branch: `git -C <path> cherry <default> <branch>` shows no line that starts with `+`,
   or its pull request is merged.
3. Everything is pushed or merged: no commit exists only here.
4. No thread worked in it for 7 days.
5. It is not the project's main folder, and it is not locked.

Also look for files that git ignores but people keep, such as `.env.local`, a database or notes. If there are any, name
them. They would be gone too.

## Steps

1. For each project, run `git -C <path> worktree list --porcelain`.
2. Check the five points. Write down the first one that fails.
3. Measure the size with `du -sh`.
4. Ask. After a yes for named items, remove them one at a time with `git worktree remove <worktree>`, without `--force`.
   If git refuses, stop and report why.

## Report

```
Safe to remove: 4 worktrees, 6.2 GB
1. cors · retry-timeouts · merged in #210, 12 days old, 1.9 GB
…
Keep: 2
- cors · faster-parse · 3 commits that are nowhere else
Remove the four?
```

## Do not

- Never use `--force`, `rm -rf`, `git branch -D` or `git clean`.
- Do not count "no answer" as a yes, and do not reuse an old yes for a new list.
- Do not remove a branch together with its worktree unless the owner asked for both.
