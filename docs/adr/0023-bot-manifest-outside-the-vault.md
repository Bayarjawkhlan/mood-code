# 0023. Bot settings live in the data folder, the soul and memory in the vault

- Date: 2026-12-12
- Status: Accepted

## Context

Spec [_root/0076](../specs/_root/0076-bots.md) phase 1 adds bots. Its AC-6 puts each bot's `SOUL.md`, `MEMORY.md`
and `memory/*.md` in the Memory vault at `<vault>/bots/<handle>/`, so the memory curator and the Memory page treat
them like notes. Each bot also has settings: handle, name, agent and model, projects, home folder, the owner's access,
the most access others get, and Paused. Later phases add triggers, channels and Who can ask, which decide what other
people can make the bot run on this Mac.

Where the settings live was open: a manifest file in the bot's vault folder, the web view's `state.json`, or a file
that Rust owns in the app data folder.

## Decision

- Rust keeps every bot's settings in `bots.json` in the app data folder (`bots/store.rs`), written atomically under
  one lock, read by the `bots_*` commands and by `session_open`. A manifest that cannot be read stops every change
  instead of being replaced.
- The vault holds only the Markdown: `SOUL.md`, `MEMORY.md`, `memory/*.md`, plus the last ten replaced versions of
  each file in `.backups/` (a dot folder, so the vault and its tools never list it).
- The handle names the vault folder; renaming a bot moves the folder. A project's vault folder never takes the name
  `bots`.

## Why

- The vault is writable by every agent with memory tools or file access, and can be synced to other machines. Access
  levels and, later, who may ask must not be editable by the agent they limit, so they stay out of it.
- `session_open` must resolve a bot to its folder without the web view, the same way it resolves memory; a Rust-owned
  file gives one place for that, as `providers.json` and `environments.json` do.
- Keeping the Markdown in the vault keeps the spec's promise that the curator and Memory page see a bot's memory.

## Cost

- A bot spans two places; deleting one moves its vault folder to the Trash and drops its entry, and its home folder
  is left alone.
- Copying a vault to another Mac carries a bot's soul and memory but not the bot itself.
- A project added to Mood Code before this change whose vault folder is already `bots` keeps it, and a bot's folder
  then sits beside that project's notes.
