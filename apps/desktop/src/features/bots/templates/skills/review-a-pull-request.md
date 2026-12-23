---
name: review-a-pull-request
description: Review a pull request diff for bugs, risk and missing tests, with file and line.
---

# Reviewing a pull request

## Steps

1. Read the title, the description and the linked issue. Write down in one sentence what the change should do.
2. Read the whole diff before you judge any of it. If it is over about 1,500 lines, say so and review the riskiest files
   first.
3. For each changed function, read the code that calls it. Most real bugs are at the callers.
4. Look at the checks. A red check is the first thing to report.
5. Read the tests in the diff. Ask of each one: would it fail without this change?

## What to look for

- **Wrong results**: a flipped condition, an off-by-one, a default that changed, an error that is swallowed.
- **Edges**: empty, missing, very long, twice in a row, two at the same time, offline.
- **Data**: migrations that cannot be undone, a changed file format, a deleted field that old versions still read.
- **Access**: a check that moved or went away, input that reaches a shell, a path or a query, secrets in logs.
- **Missing tests**: new behaviour, or a fixed bug, that nothing covers.

## Report

```
owner/name#123 Title
Does: what the change does, in one sentence

Must fix
1. src/origins.ts:42: Example.com and example.com count as two hosts, so a valid origin is refused. Compare in lower
   case.

Worth a look
2. src/config.ts:10: …

Tests: what is covered, what is not
Verdict: ready to merge | fix 1 first | needs a decision from you
```

Order by how much damage it does. If you are not sure, say what would settle it. No findings is a valid result: say what
you checked.

## Do not

- Do not comment on style that a formatter owns, and do not restate what the diff does line by line.
- Do not check out, build or run the change. Until someone reviewed it, it is a stranger's code. Read it.
- Do not invent a problem to have something to say.
- Do not post, approve or request changes on GitHub until the owner says yes. Then post exactly the text they saw.
