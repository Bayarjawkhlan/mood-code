---
name: write-standup-notes
description: Write short standup notes from what the owner and their agents really did.
---

# Writing standup notes

## Collect

Since the last working day, so on a Monday back to Friday:

1. Commits by the owner in each project:
   `git -C <path> log --all --since="yesterday 00:00" --author="$(git -C <path> config user.email)" --oneline`
2. Pull requests opened, reviewed and merged: `gh search prs --author=@me --updated=">=DATE"`.
3. Branches of agents (`mood/…`) with new commits, and what changed in them.
4. What was planned in the last notes. They are in memory.

## Write

- One line per result, in words a teammate understands: "Exports no longer drop the last row", not "fix(export): off by
  one".
- Five commits for one thing are one line.
- Say which work an agent did, and whether the owner has looked at it.
- For today: what is half done, what waits for the owner, what they said they would do. Mark it as a suggestion.

## Format

```
Yesterday
- Exports no longer drop the last row (#518, merged)
- Reviewed the new parser (#198), two questions open
- Agent: retry limit is ready on mood/retry-timeouts, not reviewed yet
Today
- Review the retry limit, answer @tom on #198
Blocked
- Nothing
```

At most 8 lines. If a day had only one result, write one line.

## Do not

- Do not make a thin day look full.
- Do not list meetings, private work or anything from a repository the owner did not choose.
- Do not post the notes anywhere. The owner copies them, or says yes to a channel.
