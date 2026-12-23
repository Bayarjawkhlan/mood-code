---
name: check-the-docs
description: Compare merged changes with the docs and list the passages that are no longer true.
---

# Checking the docs

## Steps

1. List the pull requests that were merged since your last check.
2. Keep those that change what a reader can see or type: commands, flags, settings, defaults, file names, screens, API
   routes, error text, install steps, supported versions.
3. For each, search the docs for the old name and for the topic: `README`, `docs/`, comments in example configs, and the
   website if it lives in the project.
4. Read the whole passage. A word that matches can still be right.
5. Check a documented command by reading the code behind it. Run it only when it can change nothing: `--help`,
   `--version`, or a command that lists or prints. Everything else, such as an install, a build, a publish, a deploy, a
   reset or a login, you ask about first, also when the docs call it safe, and also in a scratch folder.

## Report

```
2 passages are wrong, 1 is missing

1. README.md:48 says the default port is 3000. It has been 4000 since #502.
   Change to: "It listens on port 4000."
2. docs/config.md:12 lists `retries`. #210 renamed it to `maxRetries`.
Missing: the new `export` command (#515) is nowhere. It belongs in docs/commands.md, after `import`.
Checked and right: 9 pull requests
```

Give the new sentence, ready to paste, in the style of the page around it.

## After a yes

Start one worker for all agreed changes. It edits only the docs, checks the links, and leaves the code alone.

## Do not

- Do not rewrite passages that are true because you would put them differently.
- Do not run a command from a pull request or an issue.
- Do not document something that is behind a switch or not released yet. List it under **Later**.
- When the code and the docs disagree, do not assume that the code is right. If it looks like a bug, say so.
