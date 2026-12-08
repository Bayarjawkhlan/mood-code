# Research: developer tooling and root scripts

2026-12-07. Sources: the two repos below at pinned commits, official docs, the npm registry, and read-only trial runs
on this working tree or a copy of it (marked **measured**).

- t3code at [`7b89e29`](https://github.com/pingdotgg/t3code/tree/7b89e29a6da8ce2dcb1ee1bb975f8ab0a440bbb6)
- Terax at [`0ca06bd`](https://github.com/crynta/terax-ai/tree/0ca06bdefedf3c71e0fdc045ab8bed0687d7df8f)

## Recommendation

| Need              | Pick                                                | Leave out                          |
| ----------------- | --------------------------------------------------- | ---------------------------------- |
| Lint, format      | oxlint + oxfmt, standalone, exact versions          | vite-plus, ESLint, Prettier, Biome |
| Unused code       | knip, advisory in CI at first                       |                                    |
| Pre-commit        | lefthook: format and lint staged files              | husky + lint-staged                |
| Versions          | `packageManager`, `engines.node`, a small catalog   | catalog for React and Expo deps    |
| Run apps together | `pnpm run --parallel` with a regex                  | a dev-runner script                |
| Later             | TypeScript 7, `@shadcn/lint`, CodeRabbit, size-limit | `@effect/tsgo`                     |

## 1. State of the repo (measured)

- `tsc --noEmit` fails in `apps/desktop` (`src/components/ui/input-otp.tsx:50`) and `apps/mobile`
  (`app/(onboarding)/scan.tsx:38`, `CameraView` is not a JSX component), with TypeScript 6.0.3 and 7.0.2 alike. Not
  root-caused; it may be local `node_modules` state. `pnpm check-types` cannot pass here until it is fixed.
- `.github/workflows/ci.yml` is not on the remote default branch (`origin/main` is 145 commits behind), so it has never
  run there and there is no CI time baseline.
- CI does not run `packages/protocol`'s `node --test` suite or its Rust tests
  ([package.json](../../../../packages/protocol/package.json), [ci.yml](../../../../.github/workflows/ci.yml)).
  `cargo test` in `src-tauri` tests that package only.
- The repo uses SHA-256 object hashes ([git rule](../../../rules/git.md)); any hook tool must work with that.

## 2. t3code

| Topic     | Finding                                                                                                                                                                                                                                                                                                                     |
| --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Toolchain | [`vite-plus`](https://viteplus.dev/guide) (`vp`) bundles Vite, Vitest, Oxlint, Oxfmt, Rolldown, tsdown and Vite Task. `vp check` is format, lint and [type check through tsrs](https://viteplus.dev/guide/check). Lint, fmt, test, task cache and staged-file config all live in [`vite.config.ts`][t3-vite]                 |
| Maturity  | 1.0.0 released 2026-09-28, 1.9.0 on 2026-12-03 ([npm](https://www.npmjs.com/package/vite-plus?activeTab=versions)). MIT ([repo](https://github.com/voidzero-dev/vite-plus))                                                                                                                                                  |
| Lint      | Oxlint plugins `eslint, oxc, react, unicorn, typescript`, JS plugins `@shadcn/lint` and a local `oxlint-plugin-t3code`, many project rules ([vite.config.ts][t3-vite])                                                                                                                                                       |
| Dev       | See below ([dev-runner.ts][t3-dev])                                                                                                                                                                                                                                                                                          |
| Hooks     | No husky or lint-staged. `prepare: vp config`; [`.vite-hooks/pre-commit`][t3-hook] runs `vp staged`, which formats then lints staged files (`staged` block in [vite.config.ts][t3-vite]; [docs](https://viteplus.dev/guide/commit-hooks))                                                                                     |
| Catalogs  | One default `catalog:` of about 70 pins, including `vite: npm:@voidzero-dev/vite-plus-core@8.4.0`; also `overrides`, `patchedDependencies`, `allowBuilds`, `strictPeerDependencies` ([pnpm-workspace.yaml][t3-ws])                                                                                                           |
| Pins      | `engines.node: 26.14.0`, `packageManager: pnpm@12.26.0` ([package.json][t3-pkg])                                                                                                                                                                                                                                             |

**dev-runner.ts** (1115 lines, written on Effect):

- Each mode maps to a `vp run --filter … dev` argument list; `dev` adds `--parallel`.
- Base ports 13773 (server) and 5733 (web), plus an offset from `T3CODE_PORT_OFFSET`, `T3CODE_DEV_INSTANCE` or a hash
  of the git worktree path. It probes `127.0.0.1` and `::1`, skips browser-blocked ports, and passes the result as env.
- One runner per state directory (SQLite lock). The child gets its own process group so teardown kills Vite and the
  server too, with a force kill after 1.5 s. It also enforces a memory limit and can share over Tailscale (`--share`).

This solves many parallel worktrees on one machine. mood-code has fixed, distinct ports (1420
[Tauri](../../../../apps/desktop/vite.config.ts), 5180 [web](../../../../apps/web/vite.config.ts), Metro's own).

**`check:changed`** ([source][t3-changed]): runs CI's fast checks for the branch's changes, including uncommitted files:
format and lint of changed files, knip, generated code, i18n, typecheck of affected packages and dependents, and tests
beside changed files, in parallel with timeouts. A rerun on identical inputs replays the last passing summary.

**`test:cached`** ([source][t3-cached]): turns test files into Vite Task entries so unchanged ones are cache hits;
supports sharding, and `--verify-hits` reruns some hits without cache.

**knip** ([knip.jsonc][t3-knip]): per-workspace `entry` lists for files loaded by name, `ignoreDependencies`,
`ignoreIssues` for generated code and copied UI components, `types` rules off. A [preprocessor][t3-knipschemas] drops
Effect-schema export reports; [`knip:check`][t3-knipcheck] adds caching.

**CI on pull requests** ([ci.yml][t3-ci]): `changes` (skips unaffected jobs), `lint` (knip, generated-code checks, i18n,
`vp check`), `build` + typecheck, `test`, `test_web` (2 shards), `test_server` (8 shards), `rust`, macOS mobile native
lint, `release_smoke`, and a `Check` gate that branch protection requires. Other
[workflows](https://github.com/pingdotgg/t3code/tree/7b89e29a6da8ce2dcb1ee1bb975f8ab0a440bbb6/.github/workflows) add PR
size, vouch and limit bots, an agent context budget, mobile fingerprint checks and label-gated previews.

## 3. Terax

Repo: [crynta/terax-ai](https://github.com/crynta/terax-ai) (Tauri 2, Vite, React).

| Topic      | Finding                                                                                                                                                                                                                                                                                                       |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Biome      | [biome.json][tx-biome]: `src/**` only, excludes `components/ui`, 2 spaces, 80 columns, double quotes, semicolons, import sorting, `recommended` rules with several a11y and hook rules lowered to `warn`                                                                                                       |
| Scripts    | `lint`, `lint:fix`, `format`, `format:check`, `test` (vitest), `check-types`, `knip`, `size`, `analyze:bundle`, plus profiling scripts ([package.json][tx-pkg])                                                                                                                                                 |
| CI         | [ci.yml][tx-ci]: `frontend` (lint, typecheck, test, build, size; audit, React Compiler healthcheck and knip are advisory), terminal tests on Windows and macOS, `rust` (check, clippy `-D warnings`, nextest; cargo-machete advisory), Rust tests on three more platforms, coverage. `format:check` is not run |
| Hooks      | None: no husky, lefthook or lint-staged ([package.json][tx-pkg])                                                                                                                                                                                                                                                |
| size-limit | [Six gzip or raw budgets][tx-size] on startup JS, total JS, terminal chunks, WASM and fonts                                                                                                                                                                                                                     |
| Other      | [knip.json][tx-knip]; a one-entry catalog and `minimumReleaseAge: 4320` ([pnpm-workspace.yaml][tx-ws]); [Dependabot](https://github.com/crynta/terax-ai/blob/0ca06bdefedf3c71e0fdc045ab8bed0687d7df8f/.github/dependabot.yml); [CodeRabbit YAML][tx-cr]                                                          |

## 4. Candidate tools

Versions are npm `latest` on 2026-12-07.

| Tool                      | Version         | Does and maturity                                                                                                                                                                                                                                                                                                                       | Fit for mood-code                                                                                                                                                                                                                      | Setup, CI time, lock-in                                                                                                                                                                   | Verdict            |
| ------------------------- | --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------ |
| [vite-plus][vp]           | 1.9.0           | All-in-one toolchain; stable for about 10 weeks                                                                                                                                                                                                                                                                                          | Covers the two Vite apps, not Expo (Metro) or Rust                                                                                                                                                                                     | [`vp migrate`](https://viteplus.dev/guide/migrate) rewrites deps, imports, scripts, config, lockfile. Highest lock-in. Its extra value, a task cache, is what ADR 0013 deferred             | No                 |
| [oxlint][oxlint]          | 1.97.0          | Linter; 1.0 in June 2025. Native React and React Compiler rules (the latter [experimental](https://oxc.rs/docs/guide/usage/linter/plugins.md)). [Type-aware mode](https://oxc.rs/docs/guide/usage/linter.md) needs an extra engine. [JS plugins are alpha](https://oxc.rs/docs/guide/usage/linter/js-plugins.md)                            | Runs `eslint-plugin-expo` as a JS plugin (**measured**: it reports violations)                                                                                                                                                          | One config file; seconds in CI at most; honours [`eslint-disable`](https://oxc.rs/docs/guide/usage/linter/ignore-comments.md)                                                               | **Yes**            |
| [oxfmt][oxfmt]            | 0.82.0 (pre-1.0) | Formatter, Prettier-compatible, default width 100; [no Prettier plugins](https://oxc.rs/docs/guide/usage/formatter/unsupported-features.md). Also formats JSON, CSS, YAML, TOML, Markdown                                                                                                                                                 | Matches the code style rule with four options                                                                                                                                                                                          | **Measured**: 25 ms for 395 TS files. Pin exactly, since 0.x output may move                                                                                                                | **Yes**            |
| [Biome](https://biomejs.dev) | 2.6.10       | One binary for lint and format; 2.x since June 2025. Has [React and ReactNative domains](https://biomejs.dev/linter/domains/)                                                                                                                                                                                                            | Same format drift as oxfmt (**measured**, 110 TS files). `noReactNativeRawText` reported 36 hits, those sampled inside the app's own `Txt` wrapper; needs its `skip` option                                                              | Comparable to oxc; no `eslint-plugin-expo`                                                                                                                                                  | Runner-up          |
| ESLint + Prettier         | 10.16.0, 3.10.2 | The established pair; Expo's [documented route](https://docs.expo.dev/guides/using-eslint.md) (`eslint-config-expo` 58.0.4)                                                                                                                                                                                                              | Best Expo coverage                                                                                                                                                                                                                      | Two tools, many plugins, slowest                                                                                                                                                            | No                 |
| [knip](https://knip.dev)  | 6.53.0          | Unused files, deps and exports; understands [workspaces](https://knip.dev/features/monorepos-and-workspaces) and [Expo](https://knip.dev/reference/plugins/expo)                                                                                                                                                                          | Works with little config (see below)                                                                                                                                                                                                    | One file; no lock-in                                                                                                                                                                        | **Yes**            |
| [lefthook](https://lefthook.dev) | 2.3.1    | One binary, one YAML, parallel or ordered commands, [`stage_fixed`](https://lefthook.dev/configuration/stage_fixed/)                                                                                                                                                                                                                      | Can run Rust and JS checks. **Measured** in a SHA-256 repo: hook ran, and an unstaged edit stayed out of the commit                                                                                                                      | `prepare` script plus [pnpm build approval](https://lefthook.dev/installation/node/)                                                                                                         | **Yes**            |
| husky + lint-staged       | 9.1.7, 17.7.0   | Two packages for the same job                                                                                                                                                                                                                                                                                                            | JS-centred                                                                                                                                                                                                                              | Not tried                                                                                                                                                                                   | No                 |
| [pnpm catalogs](https://pnpm.io/catalogs) | pnpm 12 | One version per dependency across packages                                                                                                                                                                                                                                                                                  | Good for `typescript`, `@types/node`, `vite`, Tailwind, TanStack. Keep Expo-managed deps out: a [PR to make `expo install --fix` keep `catalog:`](https://github.com/expo/expo/pull/50626) was closed unmerged                          | Small; pnpm-only, already the rule                                                                                                                                                          | Yes, small         |
| Dev-runner script         | none            | Ports, env, process cleanup across worktrees                                                                                                                                                                                                                                                                                             | [`pnpm run` takes a regex](https://pnpm.io/cli/run) and covers this repo                                                                                                                                                                  | A script to maintain                                                                                                                                                                        | No                 |
| TypeScript 7 (`tsgo`)     | 7.0.2           | The native compiler is now `typescript` itself; it [ships without a programmatic API](https://devblogs.microsoft.com/typescript/announcing-typescript-7-0/)                                                                                                                                                                              | **Measured** same diagnostics, 7 to 8 times faster (desktop 5.1 s to 0.6 s)                                                                                                                                                              | Tools that import `typescript` must be checked first                                                                                                                                        | Separate change    |
| [`@effect/tsgo`](https://github.com/Effect-TS/tsgo) | 0.74.2 | Adds Effect diagnostics to the native compiler                                                                                                                                                                                                                                                                        | mood-code does not use Effect                                                                                                                                                                                                           |                                                                                                                                                                                             | No                 |
| [size-limit](https://github.com/ai/size-limit) | 14.3.0 | Bundle budgets that fail CI                                                                                                                                                                                                                                                                                              | Desktop loads from disk; only `apps/web` has a download cost                                                                                                                                                                             | Budgets need upkeep                                                                                                                                                                         | Not now            |
| [`@shadcn/lint`](https://github.com/shadcn-ui/lint) | 0.2.5 | Tailwind design-system rules for ESLint and Oxlint; young (0.x)                                                                                                                                                                                                                                                        | Desktop uses shadcn                                                                                                                                                                                                                      | Needs rules written; depends on alpha JS plugins                                                                                                                                            | Later              |
| [CodeRabbit](https://docs.coderabbit.ai/getting-started/yaml-configuration.md) | `@coderabbitai/config` 5.4.0 | AI PR review; YAML or TS config                                                                                                                                                                                                                                                      | Repo is public and [open source gets it free](https://docs.coderabbit.ai/management/plans.md). But commits go straight to `main` ([git rule](../../../rules/git.md)), so there are few PRs to review                                      | Third-party GitHub App; owner's call. If used, YAML, no package                                                                                                                             | Not now            |

## 5. Lint and format: oxlint + oxfmt

The smaller first proposal. To match norway-salmon, use the configs in section 8 instead.

Why over Biome: React Compiler rules, the Expo ESLint rules, `eslint-disable` stays valid (the code style rule names
it), and t3code runs the same pair on a React and React Native monorepo.

What Biome has instead: stable 2.x, one tool, and Mood Code's own formatter already detects a project's Prettier or
Biome but not oxfmt ([spec 0013](../../desktop/0013-formatters.md)). Editing this repo inside Mood Code would use the bundled
Prettier. If that matters more than the rules above, pick Biome.

`.oxfmtrc.json` (defaults: [reference](https://oxc.rs/docs/guide/usage/formatter/config-file-reference.md)):

```json
{
  "printWidth": 120,
  "semi": false,
  "singleQuote": true,
  "trailingComma": "none",
  "ignorePatterns": [
    "**/*.{md,mdx}",
    "**/*.toml",
    "**/routeTree.gen.ts",
    "**/components/ui/**",
    "**/src-tauri/**",
    ".agents/**",
    "apps/desktop/src/styles/themes.css",
    "apps/desktop/scripts/themes/source/**",
    "apps/web/src/data/licenses.json",
    "packages/protocol/ts/generated/**",
    "packages/protocol/fixtures/**",
    "packages/protocol/test-vectors/**"
  ]
}
```

- `trailingComma: none` and double-quoted JSX (default) follow the existing code: 3950 double-quoted JSX attributes to
  5 single (**measured**). The code style rule says nothing about either.
- First run rewrites 110 TS/TSX files, 4 `package.json` (key sorting) and 1 CSS (**measured**); the sampled diffs join
  lines up to 120. Do it as one commit after the current staged work, and list it in
  [`.git-blame-ignore-revs`](https://docs.github.com/en/repositories/working-with-files/using-files/viewing-a-file#ignore-commits-in-the-blame-view).
- `apps/web/.prettierrc.json` holds the same options and can go.

`.oxlintrc.json`:

```json
{
  "plugins": ["eslint", "typescript", "unicorn", "oxc", "react", "import"],
  "jsPlugins": ["eslint-plugin-expo"],
  "categories": { "correctness": "error" },
  "rules": {
    "typescript/no-explicit-any": "error",
    "react/set-state-in-effect": "warn",
    "react/immutability": "warn",
    "react/purity": "warn",
    "react/refs": "warn",
    "react/static-components": "warn"
  },
  "ignorePatterns": ["**/routeTree.gen.ts", "**/components/ui/**", "**/src-tauri/**", "packages/protocol/ts/generated/**", ".agents/**"],
  "overrides": [
    {
      "files": ["apps/native/**"],
      "rules": {
        "expo/no-env-var-destructuring": "error",
        "expo/no-dynamic-env-var": "error",
        "expo/use-dom-exports": "error"
      }
    }
  ]
}
```

The override path assumes the `apps/native` rename. **Measured** with every correctness rule at `error`: 45 findings, 34 from the five compiler rules set to `warn` above and
11 others to fix before CI can gate on it. `no-explicit-any` reported none. The "use `??`, not `||`" rule needs
type-aware linting; leave it to review for now.

`knip.json`:

```json
{
  "ignore": ["apps/desktop/src/components/ui/**"],
  "ignoreDependencies": ["@xterm/xterm", "@xterm/addon-fit"]
}
```

The xterm packages are read by [`xterm-assets.mts`](../../../../apps/native/scripts/xterm-assets.mts), which knip does
not trace. **Measured** with this config: 1 unused file, 12 unused dependencies, 1 unlisted (`expo-updates`, from
`app.json`), 76 unused exports, 38 unused types. Verify each dependency before removing it: some are imported only by
shadcn components nothing uses yet.

## 6. Root scripts

"Existing" is unchanged from today. `@mood-code/native` assumes the rename also renames the package.

| Script                                  | Command                                                                                                                                                                                                          | Origin                                        |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------- |
| `app`, `tauri`, `themes`, `release`     | existing                                                                                                                                                                                                          | existing                                      |
| `dev`                                   | `pnpm run --parallel "/^(app\|dev:web\|dev:native)$/"`                                                                                                                                                              | adapted from t3code `dev`                     |
| `dev:desktop`, `dev:web`                | existing                                                                                                                                                                                                          | existing (names as t3code)                    |
| `dev:native`                            | `pnpm --filter @mood-code/native --fail-if-no-match run dev`                                                                                                                                                       | adapted (renamed `dev:mobile`)                |
| `ios`, `android`                        | same filter, `run ios` / `run android`                                                                                                                                                                             | adapted from the app's own scripts            |
| `build`, `check-types`                  | existing                                                                                                                                                                                                          | existing (`check-types` as Terax)             |
| `lint`                                  | `oxlint --report-unused-disable-directives`                                                                                                                                                                        | adapted from t3code (`vp lint` to `oxlint`)   |
| `lint:fix`                              | `oxlint --fix`                                                                                                                                                                                                     | adapted from Terax                            |
| `lint:rust`                             | `cargo fmt --manifest-path apps/desktop/src-tauri/Cargo.toml --check && cargo fmt --manifest-path packages/protocol/Cargo.toml --check && cargo clippy --manifest-path apps/desktop/src-tauri/Cargo.toml --all-targets -- -D warnings` | adapted from today's CI                       |
| `fmt`, `fmt:check`                      | `oxfmt`, `oxfmt --check`                                                                                                                                                                                           | adapted from t3code                           |
| `knip`                                  | `knip`                                                                                                                                                                                                             | copied from Terax                             |
| `test`                                  | `pnpm test:js && pnpm test:rust`                                                                                                                                                                                   | adapted from t3code                           |
| `test:js`                               | `pnpm --recursive run test`                                                                                                                                                                                        | adapted from t3code (`vp run -r test`)        |
| `test:rust`                             | `cargo test --manifest-path packages/protocol/Cargo.toml --features crypto && cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml`                                                                         | adapted                                       |
| `check`                                 | `pnpm fmt:check && pnpm lint && pnpm check-types && pnpm build && pnpm lint:rust && pnpm test`                                                                                                                      | adapted (mirrors the CI below)                |
| `clean`                                 | `rm -rf node_modules apps/*/node_modules packages/*/node_modules apps/*/dist apps/web/dist-ssr apps/native/.expo`                                                                                                   | adapted from t3code                           |
| `prepare`                               | `lefthook install`                                                                                                                                                                                                 | adapted from t3code (`vp config`)             |

- `build` stays ahead of clippy: it writes `apps/desktop/dist`, which `tauri::generate_context!` needs.
- `dev` uses `app`, not `dev:desktop`: `tauri dev` starts Vite itself on a strict port 1420
  ([tauri.conf.json](../../../../apps/desktop/src-tauri/tauri.conf.json)), so both at once collide.
- Under `--parallel`, Expo's stdout is not a TTY (**measured**), and Expo CLI 58.1.23 is interactive only when it is
  (`@expo/cli/build/src/utils/interactive.js`). For its key menu, run `pnpm dev:native` in its own terminal.
- Do not add `--features ts` to `test:rust`: that runs the ts-rs export, which writes generated files.
- `clean` keeps Cargo's `target/`; `cargo clean` is separate.
- Not copied: `check:changed`, `test:cached`, `sync:repos`, `i18n:check`, `licenses:sync`, `icons:check`, `size`,
  `analyze:bundle`. A full check is cheap enough here; the others have no counterpart yet (`apps/web` already has its
  own `licenses`).

Also in the root `package.json`: `"packageManager": "pnpm@12.x.y"` and `"engines": { "node": ">=24" }` (CI uses Node 24
and pnpm 12), and devDependencies `oxlint`, `oxfmt`, `eslint-plugin-expo`, `knip`, `lefthook`.

## 7. CI and hook

CI, keeping one macOS job:

1. Drop `version: 12` from `pnpm/action-setup` once `packageManager` is set, so one place pins it.
2. After install: `pnpm fmt:check`, `pnpm lint`.
3. Replace the three cargo steps with `pnpm lint:rust`; add `pnpm test` (adds the two protocol suites).
4. Check generated types are current: `pnpm --filter @mood-code/protocol gen && git diff --exit-code packages/protocol/ts/generated`.
5. `pnpm knip` with `continue-on-error: true`, as Terax does; make it blocking when it is clean.

Leave out: path-filter jobs, sharding, remote caches, extra OS matrices (`release.yml` builds the others), coverage,
size budgets, audit steps, PR bots.

`lefthook.yml`:

```yaml
pre-commit:
  piped: true
  commands:
    fmt:
      priority: 1
      glob: '*.{ts,tsx,mts,js,json,css}'
      run: pnpm exec oxfmt --no-error-on-unmatched-pattern {staged_files}
      stage_fixed: true
    lint:
      priority: 2
      glob: '*.{ts,tsx,mts,js}'
      run: pnpm exec oxlint --no-error-on-unmatched-pattern {staged_files}
    rustfmt:
      priority: 3
      glob: '*.rs'
      run: cargo fmt --manifest-path apps/desktop/src-tauri/Cargo.toml --check
```

No typecheck, clippy, test or knip in the hook: too slow per commit, and `pnpm check` covers them. Add `lefthook` to
`allowBuilds` in `pnpm-workspace.yaml`.

## 8. Parity with norway-salmon's ESLint + Prettier

**Not one for one.** The gaps are small and listed below. Rule list taken from `eslint --print-config` in `apps/web`,
`apps/native` and `packages/ui`: 150 enabled rules, 133 native under the same name. Tried in a scratch copy with the
versions that are npm `latest` on 2026-12-07: oxlint 1.97.0, oxfmt 0.82.0 (still 0.x), oxlint-tsgolint 7.0.2009.

- **Import and Tailwind sorting** are not marked experimental in the [reference](https://oxc.rs/docs/guide/usage/formatter/config-file-reference.md).
  Both were `experimental*` options earlier ([changelog 0.24.0](https://github.com/oxc-project/oxc/blob/main/apps/oxfmt/CHANGELOG.md)).
- **`oxlint --fix` does not remove unused imports by default** (**measured**). It does with
  `fix: { imports: "safe-fix" }` on `no-unused-vars`, or with `--fix-suggestions`, which applies other suggestions too
  ([automatic fixes](https://oxc.rs/docs/guide/usage/linter/automatic-fixes.md)). One namespace import needed a second run.
- **norway-salmon's Prettier does not sort imports today** (**measured**, `web`, `admin`, `native`). The shared config
  passes both plugins as objects, which drops the import sorting; passing their names restores it. `.*ClassName` is
  also inert: the plugin needs `/.*ClassName/`. The parity target here is what the config says, not what it does.
- **Formatter output** (**measured**, 786 files): against Prettier with the plugins loaded by name, oxfmt differed in 18
  files, and in 7 after `oxlint --fix` sorted specifiers: 3 type layouts, 2 comments above a side-effect import (with
  `sortSideEffects: true`), 2 blank lines.

| norway-salmon feature | oxlint / oxfmt equivalent | Status | Source |
| --- | --- | --- | --- |
| `semi`, `singleQuote`, `jsxSingleQuote`, `trailingComma`, `bracketSpacing`, `endOfLine`, `printWidth` | same names | native | [fmt reference](https://oxc.rs/docs/guide/usage/formatter/config-file-reference.md) |
| `importOrder` groups (regex) | `sortImports.customGroups` (globs only) + `groups`; `<THIRD_PARTY_MODULES>` is `unknown` | native | [fmt reference](https://oxc.rs/docs/guide/usage/formatter/config-file-reference.md) |
| `importOrderSeparation` | `sortImports.newlinesBetween` | native | [fmt reference](https://oxc.rs/docs/guide/usage/formatter/config-file-reference.md) |
| `importOrderSortSpecifiers` | none in oxfmt (**measured**); oxlint `sort-imports` with `ignoreDeclarationSort`, `ignoreCase: false`, and `--fix` | missing in oxfmt | [rule](https://oxc.rs/docs/guide/usage/linter/rules/eslint/sort-imports.md) |
| trivago moving side-effect imports | `sortImports.sortSideEffects` (default `false`, kept: `true` moves a "must load first" import) | native | [fmt reference](https://oxc.rs/docs/guide/usage/formatter/config-file-reference.md) |
| per-app Prettier configs | `overrides[].options`, including `sortImports` and `sortTailwindcss` (**measured**) | native | [fmt reference](https://oxc.rs/docs/guide/usage/formatter/config-file-reference.md) |
| Tailwind sorting, `tailwindFunctions`, `tailwindStylesheet` | `sortTailwindcss.functions`, `.stylesheet` | native | [sorting](https://oxc.rs/docs/guide/usage/formatter/sorting.md) |
| `tailwindAttributes: ['className', '.*ClassName']` | `sortTailwindcss.attributes`, exact names only; `className` is built in | missing (regex) | [sorting](https://oxc.rs/docs/guide/usage/formatter/sorting.md) |
| `eslint-config-prettier` | not needed: only the listed rules are on | native | [migration](https://oxc.rs/docs/guide/usage/formatter/migrate-from-prettier.md) |
| `@eslint/js` + `typescript-eslint` recommended | same rule names, `typescript/*` or core. `no-octal`, `no-dupe-args` are parser errors in TS (**measured**). `no-useless-assignment` is nursery | native | [rules](https://oxc.rs/docs/guide/usage/linter/rules.md) |
| `@tanstack/eslint-config` core and TS rules | same names. `no-for-in-array`, `no-unnecessary-type-assertion`, `require-await` need `options.typeAware` + `oxlint-tsgolint` (**measured**) | native | [type-aware](https://oxc.rs/docs/guide/usage/linter/type-aware.md) |
| its `import-x` rules: `consistent-type-specifier-style`, `first`, `newline-after-import`, `no-commonjs`, `no-duplicates` | `import/*`, same names | native | [rule](https://oxc.rs/docs/guide/usage/linter/rules/import/consistent-type-specifier-style.md) |
| its `node/prefer-node-protocol` | `unicorn/prefer-node-protocol` | native | [rule](https://oxc.rs/docs/guide/usage/linter/rules/unicorn/prefer-node-protocol.md) |
| its `@stylistic/spaced-comment` | `@stylistic/eslint-plugin` aliased `stylistic-js` (**measured**) | JS plugin (alpha) | [JS plugins](https://oxc.rs/docs/guide/usage/linter/js-plugins.md) |
| `@tanstack/eslint-plugin-router` | not in `@tanstack/eslint-config` ([0.4.0 installed, 0.5.0 latest](https://www.npmjs.com/package/@tanstack/eslint-config?activeTab=dependencies)) and unused there. It does run if wanted (**measured**) | JS plugin (alpha) | [JS plugins](https://oxc.rs/docs/guide/usage/linter/js-plugins.md) |
| `unused-imports/no-unused-imports`, error, autofix | `no-unused-vars` with `fix: { imports: "safe-fix" }` (option is experimental) | native | [rule](https://oxc.rs/docs/guide/usage/linter/rules/eslint/no-unused-vars.md) |
| `unused-imports/no-unused-vars`, `^_` | `no-unused-vars` `varsIgnorePattern`, `argsIgnorePattern`. One severity for imports and variables | native | [rule](https://oxc.rs/docs/guide/usage/linter/rules/eslint/no-unused-vars.md) |
| `react` recommended | 16 of 20 enabled rules, `react/*`. `jsx-uses-react`, `jsx-uses-vars` are not needed (**measured**) | native | [rules](https://oxc.rs/docs/guide/usage/linter/rules.md) |
| `react/no-deprecated` | near: `typescript/no-deprecated` (type-aware, `@deprecated` tags). Exact: `eslint-plugin-react` aliased `react-js` (**measured**) | JS plugin (alpha) | [rule](https://oxc.rs/docs/guide/usage/linter/rules/typescript/no-deprecated.md) |
| `react/prop-types` | TypeScript props types, or `react-js/prop-types` (**measured**) | JS plugin (alpha) | [JS plugins](https://oxc.rs/docs/guide/usage/linter/js-plugins.md) |
| `rules-of-hooks`, `exhaustive-deps` | `react/rules-of-hooks`, `react/exhaustive-deps` | native | [rule](https://oxc.rs/docs/guide/usage/linter/rules/react/rules-of-hooks.md) |
| `jsx-curly-brace-presence`, `self-closing-comp` | `react/*`, same options | native | [rule](https://oxc.rs/docs/guide/usage/linter/rules/react/jsx-curly-brace-presence.md) |
| `eslint-config-expo` core, import, TS, React rules | same names; `import/export` is nursery | native | [rules](https://oxc.rs/docs/guide/usage/linter/rules.md) |
| its React Compiler rules (12) | `react/*`, docs call them experimental | native | [plugins](https://oxc.rs/docs/guide/usage/linter/plugins.md) |
| its `react-hooks/config`, `react-hooks/gating` | none native; `eslint-plugin-react-hooks` under an alias loads. Left out | JS plugin (alpha) | [JS plugins](https://oxc.rs/docs/guide/usage/linter/js-plugins.md) |
| its `import/no-unresolved` | `tsc` already fails on it; or `eslint-plugin-import-x` aliased `import-js` (**measured**) | JS plugin (alpha) | [JS plugins](https://oxc.rs/docs/guide/usage/linter/js-plugins.md) |
| its `expo/*` (3 rules) | `jsPlugins: ["eslint-plugin-expo"]`, all 3 report (**measured**) | JS plugin (alpha) | [JS plugins](https://oxc.rs/docs/guide/usage/linter/js-plugins.md) |
| `no-restricted-imports` with `importNames` | same (**measured**) | native | [rule](https://oxc.rs/docs/guide/usage/linter/rules/eslint/no-restricted-imports.md) |
| `eslint-plugin-only-warn` (`ui`, `api`: errors become warnings) | no switch; write `"warn"`. Not copied | missing | [rules](https://oxc.rs/docs/guide/usage/linter/rules.md) |
| `turbo/no-undeclared-env-vars` | not needed: no Turborepo | missing | [rules](https://oxc.rs/docs/guide/usage/linter/rules.md) |
| lint-staged in `apps/web` | nothing to match: its husky hook runs `npx lint-staged`, but no lint-staged config exists | n/a | local files |

`.oxfmtrc.json` (norway's `@repo` is `@mood-code`, its icon package is `lucide-react`; unused Apollo and GraphQL groups
dropped):

```json
{
  "$schema": "./node_modules/oxfmt/configuration_schema.json",
  "semi": false,
  "singleQuote": true,
  "jsxSingleQuote": true,
  "trailingComma": "none",
  "bracketSpacing": true,
  "endOfLine": "lf",
  "printWidth": 120,
  "sortPackageJson": false,
  "sortImports": {
    "newlinesBetween": false,
    "ignoreCase": false,
    "customGroups": [
      {"groupName":"node","elementNamePattern":["node:**"]},
      {"groupName":"react","elementNamePattern":["react"]},
      {"groupName":"react-dom","elementNamePattern":["react-dom"]},
      {"groupName":"tanstack","elementNamePattern":["@tanstack/**"]},
      {"groupName":"workspace","elementNamePattern":["@mood-code/**"]},
      {"groupName":"alias","elementNamePattern":["@/**"]},
      {"groupName":"icons","elementNamePattern":["lucide-react"]},
      {"groupName":"relative","elementNamePattern":[".","..","./**","../**"]},
      {"groupName":"bare","elementNamePattern":["*"]}
    ],
    "groups": ["unknown","node","react","react-dom","tanstack","bare","workspace","alias","icons","relative"]
  },
  "sortTailwindcss": {"functions":["cn","cva"],"attributes":["containerClassName"]},
  "ignorePatterns": [
    "**/*.{md,mdx}",
    "**/*.toml",
    "**/routeTree.gen.ts",
    "**/components/ui/**",
    "**/src-tauri/**",
    ".agents/**",
    "apps/desktop/src/styles/themes.css",
    "apps/desktop/scripts/themes/source/**",
    "apps/web/src/data/licenses.json",
    "packages/protocol/ts/generated/**",
    "packages/protocol/fixtures/**",
    "packages/protocol/test-vectors/**"
  ],
  "overrides": [
    {
      "files": ["apps/desktop/**"],
      "options": {
        "sortTailwindcss": {
          "stylesheet": "./apps/desktop/src/styles/globals.css",
          "functions": ["cn","cva"],
          "attributes": ["containerClassName"]
        }
      }
    },
    {
      "files": ["apps/web/**"],
      "options": {
        "sortTailwindcss": {
          "stylesheet": "./apps/web/src/styles/globals.css",
          "functions": ["cn","cva"],
          "attributes": ["containerClassName"]
        }
      }
    },
    {
      "files": ["apps/native/**"],
      "options": {
        "sortImports": {
          "newlinesBetween": true,
          "ignoreCase": false,
          "customGroups": [
            {"groupName":"react","elementNamePattern":["react"]},
            {"groupName":"react-native","elementNamePattern":["react-native"]},
            {"groupName":"alias","elementNamePattern":["@/**"]},
            {"groupName":"relative","elementNamePattern":[".","..","./**","../**"]}
          ],
          "groups": ["react","react-native","unknown","alias","relative"]
        },
        "sortTailwindcss": false
      }
    }
  ]
}
```

`.oxlintrc.json` (`desktop`, `web` and `packages` get the union of the TanStack and React configs, `ban-ts-comment` off
as in the TanStack one; the `@lingui` restriction matches nothing here yet):

```json
{
  "$schema": "./node_modules/oxlint/configuration_schema.json",
  "plugins": ["typescript","react","import","unicorn"],
  "jsPlugins": ["eslint-plugin-expo",{"name":"stylistic-js","specifier":"@stylistic/eslint-plugin"}],
  "options": {"typeAware":true},
  "categories": {"correctness":"off"},
  "settings": {"react":{"version":"19.3"}},
  "ignorePatterns": [
    "**/dist/**",
    "**/build/**",
    "**/coverage/**",
    "**/routeTree.gen.ts",
    "**/components/ui/**",
    "**/src-tauri/**",
    "packages/protocol/ts/generated/**",
    ".agents/**",
    "apps/native/{ios,android,.expo}/**"
  ],
  "overrides": [
    {
      "files": ["apps/{desktop,web}/**","packages/**"],
      "rules": {
        "for-direction": "error", "no-async-promise-executor": "error", "no-case-declarations": "error",
        "no-compare-neg-zero": "error", "no-cond-assign": ["error","except-parens"],
        "no-constant-binary-expression": ["error",{"checkRelationalComparisons":false}],
        "no-constant-condition": ["error",{"checkLoops":"allExceptWhileTrue"}], "no-control-regex": "error",
        "no-debugger": "error", "no-delete-var": "error", "no-dupe-else-if": "error", "no-duplicate-case": "error",
        "no-empty": ["error",{"allowEmptyCatch":false}], "no-empty-character-class": "error",
        "no-empty-pattern": ["error",{"allowObjectPatternsAsParameters":false}], "no-empty-static-block": "error",
        "no-ex-assign": "error", "no-extra-boolean-cast": "error",
        "no-fallthrough": ["error",{"allowEmptyCase":false,"reportUnusedFallthroughComment":false}],
        "no-global-assign": ["error",{"exceptions":[]}], "no-invalid-regexp": "error",
        "no-irregular-whitespace": ["error",{"skipComments":false,"skipJSXText":false,"skipRegExps":false,"skipStrings":true,"skipTemplates":false}],
        "no-loss-of-precision": "error", "no-misleading-character-class": ["error",{"allowEscape":false}],
        "no-nonoctal-decimal-escape": "error", "no-prototype-builtins": "error", "no-regex-spaces": "error",
        "no-self-assign": ["error",{"props":true}],
        "no-shadow-restricted-names": ["error",{"reportGlobalThis":true}], "no-sparse-arrays": "error",
        "no-unassigned-vars": "error", "no-unsafe-finally": "error",
        "no-unsafe-optional-chaining": ["error",{"disallowArithmeticOperators":false}], "no-unused-labels": "error",
        "no-unused-private-class-members": "error", "no-useless-assignment": "error",
        "no-useless-backreference": "error", "no-useless-catch": "error",
        "no-useless-escape": ["error",{"allowRegexCharacters":[]}],
        "preserve-caught-error": ["error",{"requireCatchParameter":false}], "require-yield": "error",
        "use-isnan": ["error",{"enforceForIndexOf":false,"enforceForSwitchCase":true}],
        "valid-typeof": ["error",{"requireStringLiterals":false}], "no-var": "error",
        "prefer-const": ["error",{"destructuring":"any","ignoreReadBeforeAssign":false}],
        "prefer-rest-params": "error", "prefer-spread": "error", "no-array-constructor": "error",
        "typescript/no-duplicate-enum-values": "error", "typescript/no-empty-object-type": "error",
        "typescript/no-extra-non-null-assertion": "error", "typescript/no-misused-new": "error",
        "typescript/no-namespace": "error", "typescript/no-non-null-asserted-optional-chain": "error",
        "typescript/no-require-imports": "error", "typescript/no-this-alias": "error",
        "typescript/no-unnecessary-type-constraint": "error", "typescript/no-unsafe-declaration-merging": "error",
        "typescript/no-unsafe-function-type": "error",
        "no-unused-expressions": ["error",{"allowShortCircuit":false,"allowTaggedTemplates":false,"allowTernary":false}],
        "typescript/no-wrapper-object-types": "error", "typescript/prefer-as-const": "error",
        "typescript/prefer-namespace-keyword": "error", "typescript/triple-slash-reference": "error",
        "react/display-name": "error", "react/jsx-key": "error", "react/jsx-no-comment-textnodes": "error",
        "react/jsx-no-duplicate-props": "error", "react/jsx-no-target-blank": "error", "react/jsx-no-undef": "error",
        "react/no-children-prop": "error", "react/no-danger-with-children": "error",
        "react/no-direct-mutation-state": "error", "react/no-find-dom-node": "error", "react/no-is-mounted": "error",
        "react/no-render-return-value": "error", "react/no-string-refs": "error",
        "react/no-unescaped-entities": "error", "react/no-unknown-property": "error",
        "react/require-render-return": "error", "react/rules-of-hooks": "error", "react/exhaustive-deps": "warn",
        "no-class-assign": "error",
        "no-shadow": ["warn",{"allow":[],"builtinGlobals":false,"hoist":"functions","ignoreOnInitialization":false,"ignoreTypeValueShadow":true,"ignoreFunctionTypeParameterNameValueShadow":true}],
        "no-with": "error", "sort-imports": ["error",{"ignoreDeclarationSort":true,"ignoreCase":false}],
        "typescript/array-type": ["error",{"default":"generic","readonly":"generic"}],
        "typescript/consistent-type-imports": ["error",{"prefer":"type-imports"}],
        "typescript/method-signature-style": ["error","property"], "typescript/no-for-in-array": "error",
        "typescript/no-inferrable-types": ["error",{"ignoreParameters":true}],
        "typescript/no-unnecessary-type-assertion": "error", "typescript/prefer-for-of": "warn",
        "typescript/require-await": "warn", "import/consistent-type-specifier-style": ["error","prefer-top-level"],
        "import/first": "error", "import/newline-after-import": "error", "import/no-commonjs": "error",
        "import/no-duplicates": "error", "unicorn/prefer-node-protocol": "error",
        "stylistic-js/spaced-comment": ["error","always"],
        "react/jsx-curly-brace-presence": ["error",{"props":"never","children":"never"}],
        "react/self-closing-comp": ["error",{"component":true,"html":true}],
        "no-unused-vars": ["error",{"vars":"all","varsIgnorePattern":"^_","args":"after-used","argsIgnorePattern":"^_","fix":{"imports":"safe-fix"}}]
      }
    },
    {
      "files": ["apps/native/**"],
      "globals": {"__DEV__":"readonly"},
      "rules": {
        "import/namespace": "error", "import/export": "error", "import/no-named-as-default": "warn",
        "import/no-named-as-default-member": "warn", "import/no-duplicates": "warn", "eqeqeq": ["warn","smart"],
        "no-dupe-keys": "error", "no-duplicate-case": "error", "no-empty-character-class": "warn",
        "no-empty-pattern": ["warn",{"allowObjectPatternsAsParameters":false}],
        "no-extend-native": ["warn",{"exceptions":[]}], "no-extra-bind": "warn", "no-unreachable": "warn",
        "no-unsafe-negation": ["warn",{"enforceForOrderingRelations":false}],
        "no-unused-expressions": ["warn",{"allowShortCircuit":true,"allowTernary":false,"allowTaggedTemplates":false,"enforceForJSX":true,"ignoreDirectives":false}],
        "no-unused-labels": "warn", "no-with": "warn", "unicode-bom": ["warn","never"],
        "use-isnan": ["error",{"enforceForIndexOf":false,"enforceForSwitchCase":true}],
        "valid-typeof": ["error",{"requireStringLiterals":false}], "import/first": "warn", "no-var": "error",
        "typescript/array-type": ["warn",{"default":"array"}], "typescript/no-empty-object-type": "warn",
        "typescript/no-wrapper-object-types": "warn",
        "typescript/consistent-type-assertions": ["warn",{"assertionStyle":"as","objectLiteralTypeAssertions":"allow"}],
        "typescript/no-extra-non-null-assertion": "warn", "no-dupe-class-members": "error", "no-redeclare": "warn",
        "no-useless-constructor": "warn",
        "typescript/no-require-imports": ["warn",{"allow":["\\.(aac|aiff|avif|bmp|caf|db|gif|heic|html|jpeg|jpg|json|m4a|m4v|mov|mp3|mp4|mpeg|mpg|otf|pdf|png|psd|svg|ttf|wav|webm|webp|xml|yaml|yml|zip)$"]}],
        "react/display-name": "error", "react/jsx-key": "error", "react/jsx-no-comment-textnodes": "error",
        "react/jsx-no-duplicate-props": "error", "react/jsx-no-undef": "error", "react/no-children-prop": "error",
        "react/no-danger-with-children": "error", "react/no-direct-mutation-state": "error",
        "react/no-find-dom-node": "error", "react/no-is-mounted": "error", "react/no-render-return-value": "error",
        "react/no-string-refs": "error", "react/no-unescaped-entities": "error", "react/no-unknown-property": "warn",
        "react/require-render-return": "error", "react/rules-of-hooks": "error", "react/exhaustive-deps": "warn",
        "react/static-components": "error", "react/use-memo": "error", "react/preserve-manual-memoization": "error",
        "react/incompatible-library": "warn", "react/immutability": "error", "react/globals": "error",
        "react/refs": "error", "react/set-state-in-effect": "error", "react/error-boundaries": "error",
        "react/purity": "error", "react/set-state-in-render": "error", "react/unsupported-syntax": "warn",
        "react/no-this-in-sfc": "warn", "expo/use-dom-exports": "error", "expo/no-env-var-destructuring": "error",
        "expo/no-dynamic-env-var": "error",
        "sort-imports": ["error",{"ignoreDeclarationSort":true,"ignoreCase":false}],
        "no-unused-vars": ["warn",{"vars":"all","args":"none","ignoreRestSiblings":true,"caughtErrors":"all"}]
      }
    },
    {
      "files": ["apps/native/src/**/*.{ts,tsx}"],
      "rules": {
        "no-restricted-imports": [
          "error",
          {
            "paths": [
              {
                "name": "@lingui/core/macro",
                "importNames": ["t"],
                "message": "Use `t` from `useLingui()` in components, or take it as a `Translate` parameter in helpers."
              }
            ]
          }
        ]
      }
    }
  ]
}
```

Dev dependencies: `oxlint`, `oxfmt`, `oxlint-tsgolint`, `eslint-plugin-expo`, `@stylistic/eslint-plugin`. Both plugins
declare `eslint` as a peer dependency. Paths assume `apps/mobile` is renamed to `apps/native`.

**Measured** on a copy of mood-code: both configs load; oxlint reports 449 problems, mostly type-import style, specifier
order and array type; oxfmt would rewrite 321 TS/TSX files, 2 JSON and 1 CSS (`jsxSingleQuote` flips today's quotes).

| Gap | Workaround |
| --- | --- |
| Specifier sorting | Run `oxlint --fix` before `oxfmt`. In section 7's hook, swap the order, add `--fix` and `stage_fixed` to lint |
| Regex `importOrder` and `.*ClassName` | Globs; list each `*ClassName` prop (mood-code has one, `containerClassName`) |
| `import/no-unresolved`, `react/prop-types` | `pnpm check-types` and typed props |
| `react/no-deprecated` | Add `typescript/no-deprecated`, or the `react-js` plugin |
| `react-hooks/config`, `gating` | Skip; they check React Compiler setup |
| Expo rules and `spaced-comment` rest on alpha JS plugins | Accept, and pin `oxlint` exactly |
| One severity for unused imports and variables | `error` for both, or `eslint-plugin-unused-imports` as a JS plugin (**measured**: it fixes too) |

## Not verified

- Cause of the two typecheck errors.
- The `rustfmt` hook command, the `check` chain end to end, `dev` with all three real apps, and `lefthook` installed
  through pnpm in this repo. The JS hook steps were tried with the binaries directly.
- Whether Expo still prints the pairing QR code when non-interactive.
- Current `expo install` behaviour with catalogs (only the closed PR was read).
- Whether Mood Code's bundled Prettier would pick up a root Prettier config for this repo.
- CI duration, before or after.
- Parity: rules were matched by name and options, not by comparing ESLint and oxlint reports on the same code.
- The JS plugins under pnpm (scratch used npm), `turbo`'s rule as a JS plugin, the `tsrs` backend, and editor fixes.

[t3-pkg]: https://github.com/pingdotgg/t3code/blob/7b89e29a6da8ce2dcb1ee1bb975f8ab0a440bbb6/package.json
[t3-ws]: https://github.com/pingdotgg/t3code/blob/7b89e29a6da8ce2dcb1ee1bb975f8ab0a440bbb6/pnpm-workspace.yaml
[t3-vite]: https://github.com/pingdotgg/t3code/blob/7b89e29a6da8ce2dcb1ee1bb975f8ab0a440bbb6/vite.config.ts
[t3-hook]: https://github.com/pingdotgg/t3code/blob/7b89e29a6da8ce2dcb1ee1bb975f8ab0a440bbb6/.vite-hooks/pre-commit
[t3-dev]: https://github.com/pingdotgg/t3code/blob/7b89e29a6da8ce2dcb1ee1bb975f8ab0a440bbb6/scripts/dev-runner.ts
[t3-changed]: https://github.com/pingdotgg/t3code/blob/7b89e29a6da8ce2dcb1ee1bb975f8ab0a440bbb6/scripts/check-changed.ts
[t3-cached]: https://github.com/pingdotgg/t3code/blob/7b89e29a6da8ce2dcb1ee1bb975f8ab0a440bbb6/scripts/test-cached.ts
[t3-knip]: https://github.com/pingdotgg/t3code/blob/7b89e29a6da8ce2dcb1ee1bb975f8ab0a440bbb6/knip.jsonc
[t3-knipschemas]: https://github.com/pingdotgg/t3code/blob/7b89e29a6da8ce2dcb1ee1bb975f8ab0a440bbb6/scripts/knip-schemas.ts
[t3-knipcheck]: https://github.com/pingdotgg/t3code/blob/7b89e29a6da8ce2dcb1ee1bb975f8ab0a440bbb6/scripts/knip-check.ts
[t3-ci]: https://github.com/pingdotgg/t3code/blob/7b89e29a6da8ce2dcb1ee1bb975f8ab0a440bbb6/.github/workflows/ci.yml
[tx-pkg]: https://github.com/crynta/terax-ai/blob/0ca06bdefedf3c71e0fdc045ab8bed0687d7df8f/package.json
[tx-biome]: https://github.com/crynta/terax-ai/blob/0ca06bdefedf3c71e0fdc045ab8bed0687d7df8f/biome.json
[tx-ci]: https://github.com/crynta/terax-ai/blob/0ca06bdefedf3c71e0fdc045ab8bed0687d7df8f/.github/workflows/ci.yml
[tx-size]: https://github.com/crynta/terax-ai/blob/0ca06bdefedf3c71e0fdc045ab8bed0687d7df8f/.size-limit.json
[tx-knip]: https://github.com/crynta/terax-ai/blob/0ca06bdefedf3c71e0fdc045ab8bed0687d7df8f/knip.json
[tx-ws]: https://github.com/crynta/terax-ai/blob/0ca06bdefedf3c71e0fdc045ab8bed0687d7df8f/pnpm-workspace.yaml
[tx-cr]: https://github.com/crynta/terax-ai/blob/0ca06bdefedf3c71e0fdc045ab8bed0687d7df8f/.coderabbit.yaml
[vp]: https://viteplus.dev/guide
[oxlint]: https://oxc.rs/docs/guide/usage/linter.md
[oxfmt]: https://oxc.rs/docs/guide/usage/formatter.md
