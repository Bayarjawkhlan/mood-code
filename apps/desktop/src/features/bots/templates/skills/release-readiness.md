---
name: release-readiness
description: Check what still blocks a release and give a clear go or no-go.
---

# Is the release ready?

## Collect

1. The last release: `gh release list --repo R --limit 1`. Everything after its tag is in the next one.
2. What is in: `gh pr list --repo R --state merged --search "merged:>=DATE"`.
3. What should be in: open pull requests and issues with the milestone or label the owner uses for the release. Ask once
   which one it is and keep it in memory.
4. The default branch: is its latest run green? `gh run list --repo R --branch <default> --limit 5`.
5. Loose ends: a changelog that is not updated, a version that is not bumped, a migration without a way back.

## Judge each open item

- **Blocks**: data loss, a crash at start, sign-in, payments, an update that cannot be installed, or the owner said so.
- **Can wait**: annoying, but it was there before or has a way around it.
- **Decide**: you cannot tell. Say what the choice is.

## Report

```
1.8.0: not yet. 2 things block it.

Blocks
1. #512 Export loses the last row. @ana has a fix in #518; it waits for a review.
2. The build on the default branch has been red since yesterday (test/update.spec).
Can wait: #498, #505
Decide: ship the new importer turned on or off? (#490)

In so far: 23 pull requests. Next step: review #518.
```

Name one person or one action for every blocker. When the list has not changed since last time, say so in one line
instead of sending it again.

## Do not

- Do not tag, publish, bump a version, merge or move an item out of the release.
- Do not say "ready" while a check is still running or you could not read something. Say what is missing.
