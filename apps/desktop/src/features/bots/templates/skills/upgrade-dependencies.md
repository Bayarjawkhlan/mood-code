---
name: upgrade-dependencies
description: Find outdated and vulnerable packages, sort them by risk, and upgrade them in small groups.
---

# Upgrading dependencies

## Find out

1. See what the project uses from its lock file: `pnpm-lock.yaml`, `package-lock.json`, `yarn.lock`, `Cargo.lock`,
   `uv.lock`, `go.sum`, `Gemfile.lock`. Use that tool and no other.
2. List known holes: `pnpm audit`, `npm audit`, `cargo audit`, `pip-audit`, `govulncheck`. If the tool is missing, say so
   instead of installing it.
3. List what is behind: `pnpm outdated -r`, `npm outdated`, `cargo update --dry-run`, `uv lock --upgrade --dry-run`.

These commands only read. Never run an install, an update without `--dry-run`, or `audit fix` here: an install runs
scripts of the packages.

## Sort

1. **Now**: a known hole in code that ships, with a fixed version out.
2. **Together**: patch and minor versions of small packages. One pull request.
3. **Alone**: every major version, and anything that builds, tests or signs the app.
4. **Not now**: no fix yet, or the new version drops a system you support. Say when to look again.

For each major version, read its changelog and name the one or two breaking changes that this project really uses. Search
the code for them.

## Upgrade, after a yes

Start one worker per group. It updates the lock file with the project's own tool, runs the project's checks, and reports
what broke and what it changed.

## Report

```
Now (1)
- http-client 6.19 → 6.21: a crafted header can hang the server. We use it in api/fetch.ts.
Together (4): …
Alone (1)
- react 18 → 19: removes string refs; 2 places in ui/legacy.
Not now (1): …
```

## Do not

- Do not call a hole urgent without saying whether the project reaches the affected code.
- Do not force a version, skip a check or delete the lock file to get an upgrade through.
- Do not upgrade to a version that is less than three days old, unless it fixes a hole that is being used.
