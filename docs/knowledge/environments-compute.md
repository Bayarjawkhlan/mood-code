# Environments as compute

How a thread of a project on this Mac runs its agent on a remote environment (spec `_root/0048`). The environment
lends memory and CPU; the project, its git history and the thread stay on this Mac. Connecting environments is spec
`_root/0033` and [ADR 0019](../adr/0019-environments-reuse-the-phone-protocol.md).

## The pieces

| Piece                    | Where                                                       |
| ------------------------ | ----------------------------------------------------------- |
| Thread and project field | `runsOn` on `Thread`, `lastRunsOn` and `syncEnvFiles` on `Project` (`state.json`) |
| Picker                   | `features/environments/components/environment-picker.tsx`, in the composer footer |
| Turn driver              | `features/environments/compute.ts`                          |
| Sync engine              | `src-tauri/src/environments/sync.rs` (manifest, rules, rsync) |
| Remote mirror project    | protocol `desktopMirror`, served by `features/remote/desktop.ts` |
| Free memory and CPU      | protocol `desktopLoad`, answered in Rust (`remote/bridge.rs`) |

## One turn

1. **Mirror**: this Mac sends `desktopMirror { projectId, name }`. The remote creates
   `~/.mood-code/mirrors/<project-id>` (its user folder; a test data dir moves it), adds it as a project marked
   `mirror` and answers with that project's id and absolute path. A mirror project and its threads are never listed
   as remote projects or threads here.
2. **Sync out** (`environment_sync_out`): walk the project with the `ignore` crate (`.gitignore`, `.ignore`, global
   excludes; `.git` and symlinks skipped; `.env*` skipped unless the project's **Send .env files to environments** is
   on) and build the manifest. Files in the base that are gone here are deleted there (`xargs -0 rm -f` over the same
   `ssh`), then `rsync -a -c --files-from` sends only the files whose hash differs from the base, so another turn's
   work in the mirror is left alone. The first sync, and the first one with no turn open after a dropped turn, is a
   full `rsync -a -c --delete` instead.
3. **Run**: the first turn on an environment starts a shadow thread in the mirror project (`desktopStart`); later
   turns send to it (`desktopSend`). The shadow thread id is kept per environment in `thread.computeThreads`. This Mac
   watches it and copies its items into the local thread (ids prefixed `<env>~`, the remote's user item dropped
   because the local one is already shown). Approvals and Questions are routed by the shadow id to the local thread
   and answered back to the remote. The remote's own provider account runs the agent.
4. **Sync back** (`environment_sync_back`), after the turn ends or stops: rsync pulls the mirror into a staging
   folder in this Mac's data folder (`--delete`, `.git/`, `*.mood-tmp` and, unless allowed, `.env*` excluded). Only
   after the pull finished does Mood Code compare and apply, so a dropped connection applies nothing.

Both directions send the project's `.gitignore` patterns as an rsync exclude list made on this Mac: macOS's openrsync
cannot read `.gitignore` files on the far side (`-f ':- .gitignore'` fails there). With any `!` pattern in the
project only folder patterns are sent, since git never re-includes a file inside an ignored folder. Excluding less
than git only pulls more; the scan still applies the real rules.

## Manifest

`<data dir>/mirrors/<environment-id>/<project-id>/state.json`:

```json
{
  "base": { "src/a.ts": { "hash": "<sha256 hex>", "size": 120, "mtimeNs": 1733750000000000000, "mode": 420 } },
  "staged": { "src/a.ts": { "hash": "<sha256 hex>", "size": 128, "mtimeNs": 1733750100000000000, "mode": 420 } },
  "openTurns": ["<turn id>"],
  "dirty": false
}
```

- `base`: per path, the content this Mac and the mirror last agreed on. Sync out sets it to this Mac's files; sync
  back moves it forward only for paths that now match on both sides (applied or already equal), never for conflicts.
  A hash is reused when size and modified time are unchanged, so only changed files are read again.
- `staged`: the pulled mirror's manifest, the hash cache for the next pull.
- `openTurns`, `dirty`: turns synced out and not yet back, and whether a turn ended without a sync back.
- `staging/`: the pulled copy of the mirror. `conflicts/<turn-id>/`: conflict copies. One sync runs at a time per
  environment and project.

## Sync-back rules

For every path in `base ∪ staged`, with `b` the hash sent, `s` the mirror's hash after the turn and `l` this Mac's
hash now (missing counts as a value):

| Case                    | Result                                                                    |
| ----------------------- | ------------------------------------------------------------------------- |
| `s == b`                | The agent did not touch it: nothing.                                      |
| `s == l`                | Already the same here: nothing.                                           |
| `l == b`                | Apply: write `s` (atomic, mode kept) or delete the local file.            |
| `l != b`, `s` exists    | Conflict: `s` is saved as a conflict copy; the local file stays as it is. |
| `l != b`, `s` deleted   | Conflict: the local file is kept; the notice says the agent deleted it.   |

A write never follows a symlink out of the project: the parent folder is canonicalized and must stay inside the
project root, and a symlink at the target is a conflict. The thread shows one notice listing applied files and each
conflict with **Compare** (the local file against the conflict copy in the diff editor).

## Offline

If the environment leaves Connected while a turn runs there, the turn ends as failed with a notice offering **Run on
This Mac** (switches the thread back and sends the same prompt here). Nothing is pulled or applied.

## Not yet

- Pairing-link environments (no SSH): the picker lists them disabled with "Needs SSH for now". The file protocol
  writes text files up to 2 MiB into existing folders only, which cannot carry a project.
- The agent's own session does not move between machines: each machine keeps its session for the thread, so a turn
  on a remote does not see turns that ran on This Mac, and the other way round. Rewind, Roll back to start and Fork are hidden on
  a thread that runs on an environment.
- Two turns of one project on one environment share the mirror, as two local threads share the folder; a file the
  user edits here while a turn there edits it too is sent out again at the next turn's sync out.
- Symlinks and files larger than rsync can send in the turn's time are not synced; git stays on this Mac.
