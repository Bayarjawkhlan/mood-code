# 0013. A pnpm workspace with the desktop app in `apps/desktop/`

- Date: 2026-12-07
- Status: Accepted

## Context

Until now the repo root was the desktop app: `src/`, `src-tauri/`, `index.html`, the Vite and TypeScript configs and
one `package.json`. A mobile app, a web app and a shared protocol package are planned. They need their own
`package.json` and build next to the desktop app, and the protocol package must be importable by all three.

## Decision

- The repo is a pnpm workspace. `pnpm-workspace.yaml` at the root lists `apps/*` and `packages/*`, and one
  `pnpm-lock.yaml` at the root covers every package.
- The desktop app is the `@mood-code/desktop` package in `apps/desktop/`: `src/`, `src-tauri/`, `index.html`,
  `vite.config.ts`, `tsconfig.json`, `tsconfig.node.json`, `public/`, `components.json`, its `package.json` and
  `scripts/themes/`. The later apps go in `apps/mobile/` (now `apps/native/`, [ADR 0017](0017-native-folder-and-per-app-docs.md)) and `apps/web/`, shared code in `packages/` (first
  `packages/protocol/`).
- The root holds what belongs to the whole repo: `docs/`, `AGENTS.md`, `CLAUDE.md`, `GLOSSARY.md`, `README.md`,
  `.agents/`, `.claude/`, `.vscode/`, `skills-lock.json`, `.gitignore`, the lockfile and a private `mood-code`
  `package.json` with only scripts. `pnpm app`, `pnpm tauri`, `pnpm themes` and `pnpm dev:desktop` forward to the
  desktop package; `pnpm build` and `pnpm check-types` run in every package.
- `scripts/themes/` moved with the app. It imports `src/lib/theme-map.ts` and writes `src/styles/themes.css`, both
  desktop files, and no other package uses it.

## Why

- pnpm is already the only package manager here; its workspaces add linking between packages and one lockfile with no
  new tool. Turborepo or Nx would add caching and task graphs that a repo of this size does not need yet, and either
  can be added over a pnpm workspace later.
- Each app keeps its own configs and dependencies, so a mobile or web toolchain cannot break the desktop build.
- Docs, agent rules and skills describe the whole product, so they stay at the root where every agent and tool finds
  them. Moving the app as a whole kept every path inside it (`frontendDist`, the `@/` alias, `include_str!` of
  `themes.css`, the theme generator) unchanged.

## Cost

- Commands now depend on where they run: `cargo` in `apps/desktop/src-tauri/`, `pnpm add` and the shadcn CLI in
  `apps/desktop/` or through `--filter`.
- Paths in `docs/rules/` and the specs are written relative to `apps/desktop/`, which a reader has to know (stated in
  `AGENTS.md`).
