# 0025. Third-party plugins run in a sandboxed frame, never as a process of their own

- Date: 2026-12-23
- Status: Accepted

## Context

Spec `desktop/0085` lets people add plugins from a folder or a Git link. A plugin's files, its manifest and everything
its page says are written by strangers. Editors with plugins usually run them in a Node process with the user's full
access. Mood Code ships no Node, and Rust owns every file and process.

## Decision

- A plugin is a folder with a `mood-plugin.json`. Themes, icon themes, prompts, shortcuts and commands are data: Rust
  checks them and the app adds them to the lists it already has. There is no background process.
- Code runs only in a tool's page: a frame with `sandbox="allow-scripts"`, served from the `mood-plugin` scheme with an
  opaque origin and a policy that allows no connection at all. It reaches the computer through a fixed table of calls
  (`CALLS` in `user_plugins/host/mod.rs`). The page only forwards a call, with the plugin's id taken from the frame that
  sent it; Rust checks the permission, the arguments and the limits.
- WebKit ignores the policy for preconnect, DNS prefetch and WebRTC, so on macOS a content rule list blocks what the
  frame's own schemes do not need, and a script removes WebRTC from every frame.
- Work that needs a real program names its command line in the manifest: programs, formatters and language servers. They
  run with the user's rights, so the review shows each line in full and none runs before the user allows it.
- The approval is stored with a hash over the permissions, hosts and command lines. When one of them changes, the
  plugin adds and runs nothing until the user has allowed the change.
- A tool can add arguments to a program only with `allowArgs` and send it input only with `allowStdin`. Both are part of
  that hash, and the review says so beside the command. With an interpreter or a shell it says that the plugin can run
  any code, and the top of the review names those commands. The button stays off until the review has been scrolled to
  the end of the access part.
- A plugin from Git is copied to `<data dir>/user-plugins/<id>/<hash>/` and served only while the files still match
  that hash, so the approval covers its code. An update of a plugin with any permission, host or command is reviewed
  first, with what is new and how many files changed, and the old version runs until then. A plugin without any updates
  directly. A folder plugin is read in place, since its author edits it; its files can change without a new review, but
  its access and its command lines cannot.
- `mood.fetch` resolves the host itself, refuses private addresses and connects to the address it checked, so a DNS
  answer cannot change in between. Redirects stay on the same host.
- `mood.openUrl` asks every time and shows the whole link, since a path or a query can carry data out. One question is
  open at a time and never changes, and a plugin can ask once every two seconds.
- `workspace:write` leaves out files that agents, editors, Git hooks and CI run or follow on their own (`runs_by_itself`
  in `user_plugins/host/files.rs`), because writing one is running code later. No call works in Mood Code's data folder
  or in `~/.mood-code`; the worktrees and scratch folders in the data folder are the user's work and stay open.
- A tool is noted on disk before its page loads and cleared when the page answers a ping. One that never answered is not
  loaded at the next start until the user asks for it, since an endless loop in a frame can stop the whole window.

## Consequences

- A plugin cannot do work while its tab is closed, and it has no npm packages or build step.
- Allowing a command line is trusting that program. The sandbox does not cover it.
- A new host call needs a row in the table, a permission, a line in `features/user-plugins/reference.ts` and a check in
  Rust. A test compares the table with the reference, and another the JSON schema with the parser.
- The rule list exists only on macOS. Before a Windows or Linux release, preconnect and DNS prefetch from a frame have
  to be tested there.

## Alternatives

- A Node or Deno process per plugin: more power, but either full access or a second permission system, and another
  runtime to ship and update.
- WebAssembly in Rust: a clean sandbox, but no user interface and a much harder start for authors.
- A signed store: no server to run one. The user judges the source, and the review shows what it asks for.
