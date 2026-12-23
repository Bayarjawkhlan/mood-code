# 0027. A job's pass belongs to one commit, and only that commit is merged

- Date: 2026-12-23
- Status: Accepted

## Context

Jobs (`_root/0090`) run agents while the owner is away. A project's check command and a second agent decide whether the
work is good, and in two of the three landing modes it is then merged with nobody watching. The agent that wants to pass
also writes the files the check runs on, and the owner's own checkout may hold work that is on no branch. A review of the
first version found passes that said nothing about what would be merged, for example when a check passed only because of
a file that was never committed.

## Decision

- **A pass names one commit.** The check and the reviewer each get a clean copy of the commit. The copy is a repository
  of its own that only borrows the objects. Folders such as `node_modules` come from the owner's checkout, never from
  the agent's.
- **That commit is what is merged.** A target branch that moved is merged into the job's branch first, and the result is
  checked and reviewed again. The target then moves forward to exactly that commit. The owner can merge a job that was
  not checked, after a dialog that says so. A landing rule cannot.
- **Branches move by compare-and-swap** (`git update-ref <ref> <new> <old>`). Merging happens in the job's worktree or
  in one the app keeps for it, never in the owner's checkout. If the target is checked out there, a clean folder gets
  the new files with `git read-tree -m -u`. Anything unclear stops the merge and the card says what is in the way.
  Nothing there is reset, cleaned, stashed or forced.
- **Each step is saved before it is taken.** After a crash the app asks Git where things stand and goes on from there.
- **Nothing is pushed without a click.** Pushing and opening or merging a pull request start only from the owner's own
  action. No job, landing rule, bot or automation calls them.

## Why

A pass for "the job" goes stale with the next edit or the next merge, and nobody is awake to notice. A commit cannot
change, so its pass cannot go stale either. Compare-and-swap gives the same certainty for the branch: if anything moved
since the app looked, nothing happens. A local merge can be undone. A push cannot be taken back from the people and
machines that have seen it, so it stays with the owner.

## Cost

- Checks run more often. In a busy project each merge can mean another full check and review of the next job.
- A check that needs files outside the commit fails in the copy, although it passes in the agent's folder. The job then
  goes to Needs you. A job that changes dependencies needs an install step in the check command.
- Merges wait while the owner's checkout has changes, a rebase in progress or an agent at work.
- Merging needs Git 2.38 or later.
- The push rule covers Mood Code's own code. In the shell of a job's agent, Git is set up so that a push over a network
  goes nowhere, but an agent with full access can undo that or use another program such as `gh`, and OpenCode shares one
  process between threads and does not get it. Only a lower access level is a boundary.

## Alternatives

- Checking in the agent's worktree: faster, but ignored files, index flags and changed packages there can make it pass.
- `git merge` in the owner's checkout: simple, but it touches files the owner may be editing and can stop half done.
- A lock instead of compare-and-swap: Git commands from a terminal or another app would not respect it.
- Pushing jobs that passed every rule: it saves a click and gives up the only step that cannot be undone.
