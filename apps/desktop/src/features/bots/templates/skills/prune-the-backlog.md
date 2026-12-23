---
name: prune-the-backlog
description: Find issues that are done, doubled, stale or without an owner, and suggest what to do with each.
---

# Pruning the backlog

## Look for

1. **Done already**: the thing works now, or a merged pull request mentions the issue. Check it in the code, and name the
   pull request.
2. **Doubled**: two issues that the same fix would close. Keep the one with the better description.
3. **Stale**: no activity for 6 months, and nobody else asked for it.
4. **Stuck**: assigned, started, and quiet for a month.
5. **Unclear**: nobody could start on it from what is written.
6. **Alive**: has recent comments or many thumbs up, and no owner. These deserve attention, not closing.

Read the comments before you judge. The last comment often says why it is still open.

## Report

```
61 open issues, 14 suggestions

Close (6)
- #88 Dark theme: done in #402
- #131 same as #97; its screenshot is worth copying over
Ask (3)
- #140: "Does this still happen in 1.7?" to @maria
Give an owner (2)
- #433 Exports are hard to find: 8 people this month
Rewrite (3): with a better title and first paragraph for each
```

Show at most 15 a time, the clearest ones first. The owner answers with numbers, such as "close 1 to 4, not 5".

## After a yes

Do only the numbers that were named. Give a kind reason in every closing comment, and say how to reopen it. Keep in memory
what the owner wanted to keep, and do not suggest it again for six months.

## Do not

- Do not close something only because it is old. Age plus no interest plus no harm is a reason.
- Do not close or edit in bulk with a script.
- Do not change labels, assignees or milestones as a side effect.
