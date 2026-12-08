# 0002. Docs per app, with shared docs at the root

Part of [0025](index.md). Decision: [ADR 0017](../../../adr/0017-native-folder-and-per-app-docs.md). Model:
norway-salmon (`AGENTS.md`, `apps/web/AGENTS.md`, `apps/native/AGENTS.md` and their `docs/`).

## Target layout

```text
AGENTS.md  CLAUDE.md  GLOSSARY.md  CONTRIBUTING.md (from 0004)
docs/
├── PRD.md
├── adr/
├── knowledge/architecture.md         new: the apps, packages/protocol, the phone remote end to end
├── rules/  workflow  git  code-style  dependencies  specs  testing
└── specs/
    ├── _root/                        specs that span apps (0023, 0025, later ones)
    ├── desktop/                      today's _root 0001–0022 and 0024
    │   ├── ui/                       today's docs/specs/ui/
    │   └── rust/                     today's docs/specs/rust/
    ├── native/
    └── web/
apps/desktop/
├── AGENTS.md  CLAUDE.md
└── docs/
    ├── knowledge/architecture.md     new
    ├── knowledge/release.md          from docs/release.md
    ├── rules/ui/    structure  conventions  theming  i18n  editor
    └── rules/rust/  structure  conventions  ipc  agents  remote
apps/native/
├── AGENTS.md  CLAUDE.md
└── docs/
    ├── knowledge/  architecture  connection  release
    └── rules/      structure  conventions  styling
apps/web/
├── AGENTS.md  CLAUDE.md  README.md (run commands only)
└── docs/knowledge/architecture.md
```

`packages/protocol` gets no `AGENTS.md`: the root `knowledge/architecture.md` covers it, and the ts-rs generation
rule stays in the desktop's `rules/rust/remote.md`. `GLOSSARY.md` stays at the repo root.

## Acceptance criteria

- **AC-1 Root AGENTS.md**: a map of the repo in the norway-salmon shape:
  - one paragraph on what the repo holds;
  - **Always apply**: pnpm only; run `pnpm check` before calling work done;
  - **Read for every task**: workflow, git, code style, testing;
  - a table of the apps that points to each app's `AGENTS.md`;
  - **Read when the task touches**: PRD, architecture, dependencies, specs;
  - skills;
  - **Adding rules** and **Editing AGENTS.md**, which also apply to every `apps/*/AGENTS.md`.

  The note that rule paths are relative to `apps/desktop/` goes away.
- **AC-2 Desktop AGENTS.md**: what the desktop app is, its **Always apply** rules, its "before done" list and a
  "Read when the task touches" table for its ten rule docs and two knowledge docs. Rules that move here from the root:
  - Tauri, React and TanStack Router;
  - the frontend never touches the file system, processes or the network, only commands through `src/lib/ipc.ts`;
  - `cargo add` in `src-tauri/`;
  - `cargo test` and `clippy` when Rust changed;
  - every string through Lingui.
- **AC-3 Native AGENTS.md**: what the phone app is (the **phone app** from the glossary); add packages with
  `pnpm exec expo install` from `apps/native`; development builds only, and native changes through `app.config.ts`
  or a config plugin and a rebuild; a table for its three rule docs and three knowledge docs.
- **AC-4 Web AGENTS.md**: what the site is, that `/mobile`, `/privacy` and `/licenses` must keep their paths
  (the desktop links to them), and a pointer to `docs/knowledge/architecture.md`, which takes the prerender, `SITE_URL`
  and licenses sections of today's `README.md`.
- **AC-5 CLAUDE.md**: the root and each app have a `CLAUDE.md` whose only content is `@AGENTS.md`.
- **AC-6 Moved docs**: every file moves with `git mv`. Each moved doc's internal links are fixed, and so are the
  paths inside it, which are now relative to its app.
- **AC-7 New knowledge docs** are written from the code, not invented. Each says how the area works today, with
  `file:line` pointers where they help:
  - **root `architecture.md`**: the apps, the protocol package, how a phone talks to the desktop, where the generated
    types come from;
  - **desktop `architecture.md`**: the entry files, routes, state file, commands and events, agent processes;
  - **native `architecture.md`**: the stack, routes, stores, the mock desktop in `src/dev/`, development builds;
  - **native `connection.md`**: pairing, socket, session, sync, secure storage, reconnect;
  - **native `release.md`**: local builds, the EAS profiles and the owner's one-time steps from 0005;
  - **web `architecture.md`**: routes, the prerender pipeline, licenses.
- **AC-8 New native rules**, from the code as it is:
  - **`structure.md`**: the folder table, what may import what, the routes rule (the route file is the screen,
    `_layout.tsx` owns navigation);
  - **`conventions.md`**: naming, component order, function style, matching the desktop's where they agree;
  - **`styling.md`**: the palette, fonts and `use-theme`, native controls through `@expo/ui`, safe areas.
- **AC-9 Specs**: the spec folders move as in the target layout and keep their numbers.
  - Every link to a moved spec is updated, including in `.agents/skills/architect/SKILL.md`, `docs/rules/specs.md`
    and the moved rule docs.
  - `docs/rules/specs.md` describes the four scopes: `_root` spans apps; `desktop`, `desktop/ui` and `desktop/rust`;
    `native`; `web`.
- **AC-10 Git rule** (`docs/rules/git.md`):
  - Work happens on a branch and reaches `main` only through a pull request that passes the `Check` gate; squash
    merge.
  - The PR title is a conventional commit.
  - Never push on your own; ask before opening a pull request.
  - No AI attribution, and the SHA-256 note, as today.
  - Commit scopes add `native`, `web`, `remote`, `protocol`, `tooling`, `ci` and `i18n`; `mobile` is no longer used.
- **AC-11 Testing rule** (`docs/rules/testing.md`): Vitest tests for pure TypeScript logic (stores, parsers,
  `protocol/client`, formatters) are committed beside the file they test as `*.test.ts`. Rust unit tests as today. No
  render or snapshot tests of components.
- **AC-12 Code style rule** (`docs/rules/code-style.md`): the TypeScript formatting line points at the oxfmt config
  instead of restating it, and names the type-aware lint rules that now enforce `??` and awaited promises (0003).
- **AC-13 No dead links**: a grep for `docs/rules/ui`, `docs/rules/rust`, `docs/specs/ui`, `docs/specs/rust` and
  `docs/release.md` finds nothing outside `.git`. Markdown links in every `AGENTS.md` and moved doc resolve to a file.

## Build plan

1. Move the desktop rules and `release.md`, fix their links. **AC-6**
2. Move the spec folders, fix every link, update `specs.md` and the `/architect` skill. **AC-9**
3. Write the root, desktop, native and web `AGENTS.md` and `CLAUDE.md` files. **AC-1** to **AC-5**
4. Write the six knowledge docs and three native rule docs from the code. **AC-7**, **AC-8**
5. Rewrite the git, testing and code-style rules. **AC-10** to **AC-12**
6. Grep and check links. **AC-13**
