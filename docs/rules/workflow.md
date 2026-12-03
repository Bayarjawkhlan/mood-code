# Workflow

## Questions are read-only

- A question is a request for an answer, not for changes. If the message asks rather than instructs ("how hard would
  it be", "why does", "should we", "can X do Y"), answer it and do not edit files.
- If the change is obvious and trivial, still answer first and offer the change.

## Blast radius

- Agent runs started from the app act on real project folders. When testing agent features, point them at a scratch
  folder, never at this repo or another real project.
- Never delete or rewrite the user's app data (`state.json` in the app data folder) to fix a bug; migrate it.
