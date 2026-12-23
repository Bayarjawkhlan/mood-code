# 0029. A project's soul lives in the memory vault, and Rust decides who reads it

- Date: 2026-12-24
- Status: Accepted

## Context

An agent in one project often needs to know what another project is. Spec `_root/0093` gives each project one short text for
that, its soul, which agents keep true. It had to be decided where the text lives, who writes it, and how a project with a
client's secrets stays closed to the others, since every agent with the memory tools can reach the same vault.

## Decision

- **The soul is `<project>/SOUL.md` in the memory vault**, not a file in the repository. It has fixed parts, those of the
  agents at most 60 lines and 4,000 characters. **From you** belongs to the user; Rust refuses an agent's update of it.
- **Agents replace named parts** of the revision they read. When a part changed since, the update is
  refused with the new text.
- **Who may read what is `memory-access.json` in the app data folder.** Every memory tool call reads it. A missing or broken
  file refuses every call. A project can be closed to the others; then it is not listed, not found by a search, not opened
  and cannot be asked, and what its own agents learn stays in its own folder.
- **A question to another project is a sub-thread that only reads**: that folder, that project's notes, no `.env` files, no
  further questions. Rust holds the limits, whatever the page sends.

## Why

`CLAUDE.md` and `AGENTS.md` tell somebody how to work in the code, and they are committed for everybody. The soul is for the
user's other projects, it holds what the user would tell a colleague, and it changes without a commit. The vault is where
the curator, the graph and the Memory page already work. The access list stays out of the vault for the reason in ADR 0023:
an agent must not be able to edit the limits it works under.

## Cost

- The soul is not shared with a team through the repository.
- OpenCode runs one server for all threads of an instance, so the app cannot tell its projects apart. While any project is
  closed, OpenCode threads cannot save notes that other projects read.
- A shell command can still read any file the user can. For an agent at full access, "closed" is about the memory tools, not
  a wall between folders. Only a question to a project and work for other people are held to one folder.
- A soul is only as true as its last update. The curator checks after a thread, which costs a small model run.

## Alternatives

- `SOUL.md` in the repository: shared and versioned, but it would put notes about the user's other projects into commits.
- Let agents read the other project's code directly: always current, but slow, and it needs access to every folder.
- One file that lists all projects: simple to read, and closing one project would mean cutting it out of a shared text.
