# Mood Code

A pnpm monorepo for Mood Code: an agent harness (Claude Code, Codex and other CLIs), a code editor and a terminal in
one desktop window, a phone app that drives it, and the website. The shared protocol between desktop and phone is in
`packages/protocol/`. Each app has its own `AGENTS.md`; read it before editing that app.

| App                          | What it is                                      | Rules                                           |
| ---------------------------- | ----------------------------------------------- | ----------------------------------------------- |
| `apps/desktop`               | Tauri 2 app: React frontend, Rust backend       | [apps/desktop/AGENTS.md](apps/desktop/AGENTS.md) |
| `apps/native`                | The phone app (Expo, iOS and Android)           | [apps/native/AGENTS.md](apps/native/AGENTS.md)   |
| `apps/web`                   | The website, prerendered to static pages        | [apps/web/AGENTS.md](apps/web/AGENTS.md)         |

## Always apply

- `pnpm` only, never npm, yarn or bun.
- Run `pnpm check` from the repo root before calling work done.

## Read for every task

| Doc                                                  | Why                                              |
| ---------------------------------------------------- | ------------------------------------------------ |
| [docs/rules/workflow.md](docs/rules/workflow.md)     | A question gets an answer, not an edit           |
| [docs/rules/git.md](docs/rules/git.md)               | Branches, pull requests and commit format        |
| [docs/rules/code-style.md](docs/rules/code-style.md) | Formatting, comments, naming in both languages   |
| [docs/rules/testing.md](docs/rules/testing.md)       | Which tests are committed and where              |

## Read when the task touches

| Doc                                                  | When                                                                    |
| ---------------------------------------------------- | ----------------------------------------------------------------------- |
| [PRD](docs/PRD.md)                                   | What the product does; update it when a feature is added or changed     |
| [Architecture](docs/knowledge/architecture.md)       | How the apps fit together, `packages/protocol`, the phone remote        |
| [Glossary](GLOSSARY.md)                              | Naming anything a user sees: thread, project, paired device, phone app  |
| [Dependencies](docs/rules/dependencies.md)           | Adding or upgrading a package or crate                                  |
| [Specs](docs/rules/specs.md)                         | Writing a spec in `docs/specs/` or a decision in `docs/adr/`            |

## Skills

Project skills live in `.agents/skills/` (`.claude/skills` links to it). The pipeline is `/scope`, `/architect`,
`/develop`, `/check`, `/test`, `/debug`, `/sync`, `/document`, `/audit`.

## Adding rules

Add a rule to `docs/rules/` or to an app's `docs/rules/` only when the owner asks for it. Never add one on your own.

## Editing AGENTS.md

Applies to this file and to every `apps/*/AGENTS.md`.

- Keep only the few rules that apply to every task, and tables that say which doc to read when.
- Features, screens and flows go in a spec, `docs/PRD.md` or a `docs/knowledge/` doc; decisions go in an ADR.
- One meaning lives in one place: link to the doc, don't copy it.
- Keep a line only if it changes what an agent does. Cut what the code, `package.json` or a config already shows.
- When a doc moves or is deleted, update every pointer to it in the same change, then grep for the old path.
