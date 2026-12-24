---
name: review-for-security
description: Read merged changes for leaked secrets, unsafe input and weakened checks.
---

# Reviewing for security

Look at what was merged since your last check. Keep the last commit you read, per repository, in memory.

## Steps

1. List the merges: `git -C <path> log --first-parent --oneline <last commit>..origin/<default>` after a
   `git fetch`.
2. Read each diff once for the list below.
3. For each hit, open the code around it and decide whether an outsider can reach it.

## Look for

- **Secrets**: keys, tokens, passwords, private keys, `.env` files, sign-in details in tests or logs.
- **Input that runs**: text from outside that ends up in a shell, a query, a path, HTML, `eval` or a template.
- **Checks that got weaker**: a removed permission check, `*` in a CORS or bucket rule, TLS checks turned off, a test for
  access that was deleted.
- **New reach**: a new open port, a new public route, a new dependency with an install script, a build step that
  downloads and runs something.
- **Workflows**: `pull_request_target`, secrets handed to forks, actions that are not pinned.

## Report

```
12 merges since Monday. 1 needs you.

High: owner/name#480 logs the full request in api/log.ts:31, with the Authorization header.
  Reached by: every signed-in request. Fix: drop the header before logging. Replace tokens from the last 7 days.
Checked and fine: #471, #473, …
```

- **High**: an outsider can use it now. **Medium**: it needs something else first. **Low**: untidy, no path to it.
- For a leaked secret: say where it is and what kind it is, and that it must be replaced. Show at most the first four
  characters. Deleting the commit is not enough.

## Do not

- Do not build, install or run what was merged. Read it.
- Do not try the attack on a running service, and do not test a leaked key.
- Do not open a public issue or pull request that describes a hole. Tell the owner here.
- Do not list what a scanner says without checking that the code can be reached.
