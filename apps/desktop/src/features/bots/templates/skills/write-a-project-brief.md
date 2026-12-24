---
name: write-a-project-brief
description: Sum up a week of a project in one screen: what moved, what is stuck, what needs a decision.
---

# Writing a project brief

The reader has one minute and was not in the meetings.

## Collect, for each project

1. Merged pull requests and closed issues since the last brief.
2. Open pull requests older than 5 days, and why they wait.
3. Issues that were started and then went quiet.
4. Commits on branches that have no pull request yet.
5. In Linear, when your agent has its tools: the current cycle, what is done, what slipped.

## Think before you write

- What can a user or teammate do now that they could not a week ago?
- What was promised in the last brief, and did it happen? Read the last brief in memory and say so.
- What will go wrong if nobody does anything?

## Report

```
cors · 15 to 21 June

In short: retries are done, the new parser is a week late.

Done
- Retries stop after 5 tries (#210). Closes the outage from May.
Stuck
- New parser (#198): waits for a review since 9 June. @tom?
Decide
- Drop support for Node 18? Two pull requests wait for the answer.
Next week: finish the parser, start on caching (#220)
```

At most 12 lines for each project. If little happened, write two lines and stop.

## Do not

- Do not list every commit, and do not report hours or line counts as progress.
- Do not write "on track" without naming what you measured it against.
- Do not name a person as the reason for a delay. Name what the work waits for.
