# 0033. Environments: run threads on other machines

**Date**: 2026-12-08
**Status**: Proposed
**UI**: yes (desktop and phone)

## Summary

Mood Code can add other machines as environments, like T3 Code. This Mac is the local environment; a remote one is
another computer running Mood Code, added by a pairing link or over SSH. Its projects, threads, terminals and files
show in this Mac's window and can be driven from here. A paired phone reaches every environment through this Mac and
asks which one runs a new thread when there are two or more.

## Context

The owner's request of 2026-12-08, item 14, with T3 Code screenshots: Settings → Environments (Map/List, "This device"
linked to "Bayar's MacBook Pro"), **Add Environment** with **Remote link** (host + pairing code, "paste a full pairing
URL to fill both fields") and **SSH** (host or alias, username, port), and a thread hover card naming its machine.
"The connected phone can use all environments connected to the main device. With two environments the phone should
select which environment runs the thread."

Settled in Q23–Q26 and Q34–Q39, adjusted by ADR 0019 (the remote side is the Mood Code app, not a windowless server).
Terms: **Environment**, **local environment**, **remote environment** in `GLOSSARY.md`.

## Requirements

**Acceptance criteria**:
- **AC-1 Settings → Environments** (group Connections, with Devices): **This Mac** (local), then each remote environment
  with its name, address, how it connects (link or SSH), status (**Connected**, **Connecting…**, **Offline**, **Needs
  update**), its providers and signed-in accounts, **Open terminal** (a terminal tab on that machine), **Rename**,
  **Remove**. **Add environment** opens the dialog. No map view, no "turn off local" switch.
- **AC-2 Remote link**: on the remote machine, Settings → Devices → **Pair a desktop** shows a pairing link and an
  8-character code (single use, 5 minutes). On this Mac the dialog takes host and code, or the pasted link fills both;
  both machines show the key fingerprint and the remote asks Allow / Deny, as phone pairing does.
- **AC-3 SSH**: host or alias (from `~/.ssh/config`, searchable), username, port. Mood Code runs the system `ssh` with
  the user's agent and config, opens a local port forward to the remote app's port, starts the remote app when it is not
  running (`open -a "Mood Code" --args --hidden` on macOS; `xvfb-run` on Linux when present), and pairs over the tunnel
  without asking for a code (SSH already proved the user). The tunnel reconnects with backoff.
- **AC-4 Versions**: a remote on a different Mood Code version shows **Needs update** and stays disconnected until both
  match (the remote's own updater; **Update** sends it the command when connected over SSH).
- **AC-5 Projects**: a remote environment's projects appear in the project pickers and the thread list filter with the
  environment's name; **Add project** asks for the environment (when there are two or more) and browses that machine's
  folders.
- **AC-6 Threads**: remote threads are listed with local ones; with two or more environments a row and its hover card
  name the environment. Opening one shows the full thread (messages, tool cards, subagents, approvals, Questions) and
  the composer drives it: send, queue, stop, approve, answer, change model and access level. A new thread from the
  palette runs on its project's environment.
- **AC-7 Terminals and files**: a remote project's bottom panel opens terminals on that machine; its Files tree lists
  that machine's files and the editor opens and saves them (atomic write on the remote).
- **AC-8 Offline**: when an environment drops, its threads stay listed, greyed and marked **Offline**; open views keep
  the last content read-only; the composer says it is offline. Reconnecting refreshes them.
- **AC-9 Phone**: the main desktop relays: the phone lists threads and projects from every connected environment, with
  environment names when there are two or more; starting a thread asks for the environment first (then the project);
  every action on a remote thread is forwarded to its environment. The phone never connects to a remote directly.
- **AC-10 Security**: a remote accepts only desktops paired with it; a desktop pairing grants what a phone pairing
  grants plus file writes and project listing; revoking it in the remote's Settings → Devices closes the link.
- **AC-11 Not in v1**: Git tab, Search, Scripts and formatters on remote projects (shown disabled with "Not available on
  remote environments yet").

## Decision

ADR 0019: reuse the phone protocol (MCR1 over WebSocket) with desktop-client messages, and relay phone commands.

## Build plan

1. Protocol: desktop-client role, full thread view, project list, file write, terminal; Rust and TS types; tests.
2. Remote side: **Pair a desktop**, serving the new messages from the existing dispatcher.
3. Client side: environment store (Rust connection manager, `environments.json` in the data folder), Settings →
   Environments, Add dialog (link, then SSH tunnel).
4. UI: remote projects, threads, terminals and files through an environment-aware IPC layer (AC-5–8).
5. Phone relay and environment picker (AC-9). German strings, PRD and architecture docs.
