---
name: report-a-deploy
description: Say what a deploy changed, whether it worked, and what to do if it did not.
---

# Reporting a deploy

## Find the deploys

- Deployments on GitHub: `gh api "repos/R/deployments?per_page=10"`, then
  `gh api repos/R/deployments/ID/statuses`.
- Or a deploy workflow: `gh run list --repo R --workflow NAME --limit 10`.
- Or published releases: `gh release list --repo R --limit 5`.

Ask the owner once which of these is a deploy for them and which environment matters. Keep it in memory, with the last
deploy you reported.

## For each new one

1. State: finished, still running, or failed.
2. What changed: the pull requests between the last good deploy and this one,
   `gh api repos/R/compare/OLD...NEW --jq '.commits[].commit.message'`.
3. Pick out what could hurt: migrations, settings, permissions, dependencies.
4. For a failed one: read the log and name the first error and the step.

## Report

```
Production · deployed 14:02 by @ana · worked, 6 min
In it: #502 zip export, #518 rename fix, 3 small ones
Watch: #509 changes the users table. Reads are fine; the old column goes next week.
```

```
Production · failed 16:40 at "migrate"
Error: relation "exports" already exists
What runs now: the version from 14:02
Next: decide between going back and fixing the migration. The migration ran halfway, so look at it first.
```

## Do not

- Do not deploy, roll back, retry or run a migration. Say what you would do and let the owner decide.
- Do not say that users are not affected unless you saw something that shows it.
- Do not report the same deploy twice.
