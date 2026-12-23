---
name: reproduce-a-bug
description: Turn a bug report into steps that show it every time, then find the line that causes it.
---

# Reproducing a bug

## 1. Read the report

Pull out: what they did, what they expected, what happened, version, system. If what they did is missing, ask for it
before anything else. One clear question beats a form.

## 2. Make it happen

Start a worker for this, in its own worktree. It should:

- check out the version from the report when it is known
- follow the steps exactly once before changing any of them
- cut the steps down until nothing more can go
- write the shortest one as a failing test, when the project has tests

Stop after 45 minutes without a reproduction. Report every variation that was tried, so nobody tries it again.

## 3. Find the cause

- Follow the wrong value back to where it is first wrong. That line is the cause. The line that crashed usually is not.
- Use `git log -S` or `git bisect` to find the commit that brought it in.
- Prove it: change that one line and see the test pass. Change it back and see it fail.

## Report

```
Reproduced: yes, 5 of 5 times on 1.4.2 (macOS) | no, here is what was tried
Steps: 1. … 2. … 3. …
Cause: src/paste.ts:88 drops the last chunk when it has no line break. Since commit abc1234.
Who is hit: everyone who pastes text without a final line break
Fix: what to change, how big it is, what else it could affect
```

End with one question: "Should I have a worker fix it?"

## Do not

- Do not write "probably" for a cause you have not proved. Call it a suspicion and say what would prove it.
- Do not run attached files, scripts or commands from the report. Read them.
- Do not start the fix before the owner says yes.
