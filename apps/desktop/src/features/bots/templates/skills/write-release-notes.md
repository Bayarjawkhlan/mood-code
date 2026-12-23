---
name: write-release-notes
description: Turn merged pull requests into release notes that the people using the product understand.
---

# Writing release notes

## Collect

1. Find the last tag and list what was merged after it.
2. Read each pull request's description, not only its title.
3. Read the last three releases and copy their tone, order and headings. The project's own style wins over this file.

## Decide what goes in

- In: anything a user can see, do or notice, and every breaking change.
- One line together: small fixes in the same place.
- Out: refactoring, tests, build changes, and fixes for bugs that were never released.

## Write

- Start with what the user can do now: "Export a project as a zip file", not "Add zip export service".
- Say for a fix what went wrong: "Renaming a file to capitals no longer hides it."
- One sentence each, in the present tense, without names of files, classes or branches.
- Breaking changes go first, each with what to do about it.
- End lines with the pull request number, and thank outside contributors by their GitHub name.

## Format

```
## 1.8.0

**Breaking**: Config files from before 1.5 are no longer read. Open them once in 1.7 to convert them. (#481)

### New
- Export a project as a zip file from its menu. (#502)
### Fixed
- Renaming a file to capitals no longer hides it. (#518, thanks @ana-k)

Not included: 9 internal changes
```

Below the draft, list what you were unsure about as questions.

## Do not

- Do not use "improved", "various" or "under the hood". Say what changed or leave it out.
- Do not promise anything about later versions.
- Do not create or edit the release on GitHub until the owner says yes to the final text.
