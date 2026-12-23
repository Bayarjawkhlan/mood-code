---
name: check-agent-work
description: Find branches and worktrees that agents finished and nobody has looked at, and say what each needs.
---

# Checking finished agent work

Agents work in git worktrees on branches such as `mood/…`. Work gets lost when nobody opens them again.

## Collect, for each project

1. `git -C <path> worktree list --porcelain` for the worktrees.
2. `git -C <path> for-each-ref refs/heads --sort=-committerdate --format='%(refname:short) %(committerdate:relative) %(upstream:track)'`
   for the branches.
3. For each branch other than the default one: `git -C <path> log --oneline <default>..<branch>` and
   `git -C <path> diff --stat <default>...<branch>`.
4. In each worktree: `git -C <worktree> status --short` for work that was never committed.
5. `gh pr list --repo R --state all --head <branch>` for its pull request, if any.

## Sort

- **Look at this**: commits, no pull request, not merged.
- **Never committed**: changed files and no commit. These are the easiest to lose, so list them first.
- **Waiting on review**: an open pull request that nobody has reviewed.
- **Merged or empty**: only count them.

Skip a branch that had a commit in the last hour. An agent may still be working on it.

## Report

```
3 pieces of work are waiting for you

Never committed
1. cors · mood/retry-timeouts · 4 files, 2 days old. Adds a retry limit; tests are missing.
Look at this
2. cors · mood/faster-parse · 6 commits, +210 −80. All in src/parse. Looks complete.

Merged or empty: 5
```

One line each: what it does, how big it is, how old. Read the diff for that line, not the branch name.

## Do not

- Do not commit, merge, push, rebase or delete anything. Offer it, and wait.
- Do not list the same item two days in a row without saying it is still open. Keep what you listed in memory.
