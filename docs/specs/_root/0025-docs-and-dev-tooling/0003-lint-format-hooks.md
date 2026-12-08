# 0003. Lint, format, unused code, tests, the pre-commit hook and root scripts

Part of [0025](index.md). Configs and measurements: [research.md](research.md) sections 5, 6 and 8.

## Acceptance criteria

- **AC-1 Versions**:
  - Root devDependencies `oxlint`, `oxlint-tsgolint`, `oxfmt`, `eslint-plugin-expo`, `@stylistic/eslint-plugin`,
    `knip`, `lefthook` and `vitest`, pinned to exact versions (no `^`), since oxfmt is still 0.x and its output may
    change.
  - The root `package.json` sets `packageManager` (the pnpm version CI uses) and `engines.node` (`>=24`).
- **AC-2 Format** (`.oxfmtrc.json` at the root): the config from research section 8, with
  - `semi: false`, `singleQuote: true`, `jsxSingleQuote: true`, `trailingComma: "none"`, `endOfLine: "lf"`,
    `printWidth: 120`;
  - import sorting with the listed groups; Tailwind class sorting for `cn` and `cva` with each app's stylesheet;
  - the `apps/native` override (no Tailwind, its own import groups);
  - the listed ignore patterns.

  `apps/web/.prettierrc.json` is deleted.
- **AC-3 Lint** (`.oxlintrc.json` at the root):
  - The config from research section 8 for `apps/desktop`, `apps/web`, `packages/*` and `apps/native`.
  - `options.typeAware` is not set in the file, so the hook stays fast. The CI and `check` run pass `--type-aware`,
    which turns on these rules as errors:
    - `typescript/prefer-nullish-coalescing` (the code style's "use `??`, not `||`");
    - `typescript/no-floating-promises`;
    - `typescript/no-misused-promises`.
  - norway-salmon's Lingui `no-restricted-imports` rule is not copied: the desktop i18n rule allows `t` from
    `@lingui/core/macro` in plain functions.
  - `--report-unused-disable-directives` is on, and `lint` passes `--deny-warnings`, so a warning fails CI too. The
    hook still only prints warnings.
- **AC-4 Lint starts clean**: before the CI gate turns on, `pnpm lint` reports no errors. Each existing finding is
  fixed, or its rule is set to `warn` in the config with a one-line reason. React Compiler rules on the desktop start
  at `warn`, per research section 5.
- **AC-5 Unused code** (`knip.json`): the config from research section 5. The 12 unused dependencies are checked one
  by one and removed when nothing imports them. Unused exports are removed, or ignored with a reason when a
  generated or shadcn file needs them. After that, `pnpm knip` exits 0.
- **AC-6 Tests**: Vitest at the root with a workspace config. Every package with `*.test.ts` files runs in
  `pnpm test:js`, and `packages/protocol` keeps its own `node --test` suite. At least one Vitest test exists, for a
  pure function in the desktop or native app, so the runner is exercised.
- **AC-7 Hook** (`lefthook.yml`): the hook from research section 7.
  - It runs on staged files only: oxfmt (with `stage_fixed`), then oxlint without type-aware mode, then `cargo fmt
    --check` when an `.rs` file is staged.
  - It never runs typecheck, clippy, tests or knip.
  - `lefthook` is listed in `allowBuilds` in `pnpm-workspace.yaml`, and `prepare: lefthook install` installs it on
    `pnpm install`.
- **AC-8 Root scripts**: exactly this set. Commands are as in research section 6, renamed where shown.

  | Script | Does |
  | --- | --- |
  | `app`, `tauri`, `themes`, `release` | unchanged |
  | `dev` | desktop app (`app`), web and native in parallel |
  | `dev:desktop`, `dev:web`, `dev:native` | one app each |
  | `native:ios`, `native:android` | `expo run:ios`, `expo run:android` in `apps/native` (0005) |
  | `build`, `check-types` | unchanged, recursive |
  | `lint`, `lint:fix` | `oxlint --type-aware --deny-warnings --report-unused-disable-directives`; `lint:fix` adds `--fix` |
  | `lint:rust` | `cargo fmt --check` and clippy `-D warnings` for `src-tauri` and `packages/protocol` |
  | `fmt`, `fmt:check` | `oxfmt`, `oxfmt --check` |
  | `knip` | `knip` |
  | `test`, `test:js`, `test:rust` | all tests; Vitest plus `node --test`; `cargo test` for both crates |
  | `gen:check` | regenerate protocol types and fail on a diff |
  | `check` | `fmt:check`, `lint`, `check-types`, `build`, `lint:rust`, `test`, `knip`, `gen:check`, in that order |
  | `clean` | removes `node_modules`, `dist`, `dist-ssr` and `.expo` folders; keeps Cargo's `target/` |
  | `prepare` | `lefthook install` |

- **AC-9 Format commit**: one commit, `style: format the repo with oxfmt`, holds only the output of `pnpm fmt` plus
  `oxlint --fix` import sorting. A later commit adds its hash to `.git-blame-ignore-revs`.

## Build plan

1. Add the devDependencies, `packageManager`, `engines`, and the oxfmt, oxlint, knip and lefthook configs. **AC-1**,
   **AC-2**, **AC-3**, **AC-7**
2. Run `pnpm lint` and fix or downgrade each finding; clean up knip's report. **AC-4**, **AC-5**
3. Add Vitest and the first test. **AC-6**
4. Write the root scripts and run `pnpm check` until it passes. **AC-8**
5. The format commit, then the blame-ignore commit. **AC-9**

## Why these tools

oxlint and oxfmt cover what norway-salmon's ESLint and Prettier setup does: 133 of its 150 rules natively, plus
import and Tailwind sorting. The gaps are listed in research section 8. lefthook is one binary and one YAML file, and
it can also check staged Rust files, which husky with lint-staged cannot. Options weighed: [rationale.md](rationale.md).
