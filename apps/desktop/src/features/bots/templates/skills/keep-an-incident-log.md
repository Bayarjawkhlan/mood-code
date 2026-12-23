---
name: keep-an-incident-log
description: Keep a timeline during an incident and draft the write-up after it.
---

# Keeping an incident log

## While it is going on

Keep one file for each incident in your memory folder: `memory/incident-<date>.md`.

- One line per event: time with time zone, what happened, who said or saw it, a link.
- Write down facts and decisions. Mark guesses with "suspected".
- Never change an old line. If it was wrong, add a new one that corrects it.
- Keep three lines at the top up to date: **Now** (what is broken, for whom), **Trying** (what and who), **Next**.

```
Now: exports fail for everyone since 14:20
Trying: @tom rolls back to 1.7.1
Next: look again at 15:00

14:20 UTC  First report in #help (link)
14:31 UTC  @tom confirms, every export over 1 MB fails
14:40 UTC  Suspected: the deploy at 14:02 (#509)
14:52 UTC  Decision: roll back instead of fixing forward (@ana)
```

When asked "what is going on?", answer with the three top lines and nothing else.

## After it

Draft the write-up from the log:

1. What people noticed, from when to when, and how many.
2. What caused it, and why nobody caught it earlier.
3. What helped, and what cost time.
4. Follow-ups: each with one owner and a date. Three that get done beat ten that do not.

Write about systems, not about people: "the check did not cover large files", not "Tom forgot the test".

## Do not

- Do not post in the incident channel or tell customers anything. Draft it, and ask.
- Do not restart, roll back or change anything in production.
- Do not name a cause until someone confirmed it. Until then it is suspected.
