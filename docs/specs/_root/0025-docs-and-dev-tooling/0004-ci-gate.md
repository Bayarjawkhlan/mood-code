# 0004. The pull request gate: CI, branch protection, supply chain

Part of [0025](index.md). Reference: t3code's `ci.yml` and Terax's CI (research sections 2 and 3).

## Acceptance criteria

- **AC-1 Triggers**: `.github/workflows/ci.yml` runs on `pull_request`, `merge_group` and `push` to `main`. Each
  pull request has one concurrency group, so a new push cancels the old run.
- **AC-2 Changes job**: a `changes` job (`dorny/paths-filter`) sets outputs `js`, `rust` and `native` from the
  changed paths. A pull request that touches only docs runs only the gate. A `merge_group` or `push` run always runs
  every job.
- **AC-3 Jobs**:

  | Job | Runner | Steps |
  | --- | --- | --- |
  | `js` | ubuntu | install with frozen lockfile, `fmt:check`, `lint` (type-aware), `check-types`, `build` (web and desktop frontend), `test:js`, `knip`, `gen:check` |
  | `rust` | macOS, ubuntu, windows matrix | toolchain with rustfmt and clippy, `rust-cache`, the Linux Tauri system packages on ubuntu, frontend `build` (needed by `generate_context!`), `lint:rust`, `test:rust`; Windows runs only the protocol tests, since the desktop tests assume Unix shells and `/` paths |
  | `native` | ubuntu | install, `npx expo-doctor`, `expo export` for ios and android, Expo fingerprint compared with `main` and printed in the job summary |
  | `desktop-bundle` | macOS, ubuntu, windows matrix, when `js` or `rust` changed | unsigned `tauri build --debug` |
  | `check` | ubuntu, `if: always()` | fails unless every needed job succeeded or was skipped by `changes` |

- **AC-4 One required check**: branch protection on `main` requires only `check`. Adding a job never needs a
  settings change.
- **AC-5 Up to date before merge**: GitHub offers merge queues only to organization repos, and this repo is personal.
  Instead, the ruleset's required status check is strict: a pull request must contain the latest `main`, and `check`
  must pass on that state. The workflow keeps its `merge_group` trigger, so a merge queue can be turned on if the repo
  moves to an organization.
- **AC-6 Branch protection on `main`**:
  - pull request required, 1 approval, conversations resolved; admins bypass only from a pull request's merge
    box, because GitHub doesn't let an author approve their own pull request;
  - linear history; no force push; no deletion;
- **AC-7 Fork safety**:
  - Workflows declare `permissions: contents: read` at the top level and raise permissions per job only where
    needed. No workflow uses `pull_request_target`.
  - The repository requires approval to run workflows from first-time contributors.
  - Every third-party action is pinned to a full commit SHA, with the version in a trailing comment.
- **AC-8 Supply chain**:
  - **Renovate** (`renovate.json`): weekly, grouped (Expo SDK packages together, Tauri together, Rust crates
    together, GitHub Actions together), with `minimumReleaseAge: "3 days"`.
  - **pnpm**: `minimumReleaseAge: 4320` in `pnpm-workspace.yaml`.
  - **`cargo-deny`**: a `deny.toml` for advisories, licenses and duplicate checks, run in the `rust` job on ubuntu
    only.
  - **CodeQL**: JavaScript/TypeScript and Rust, on pull requests and weekly, in `codeql.yml`.
- **AC-9 Contributor files**:
  - `CONTRIBUTING.md`: setup, the three dev commands, `pnpm check`, the pull request flow, commit format, and where
    docs live.
  - `.github/pull_request_template.md`: what and why, how it was tested, a checklist ending in `pnpm check`.
  - `.github/ISSUE_TEMPLATE/` with bug and feature forms.
  - `.github/CODEOWNERS` with the owner on `*`.
  - `pr-title.yml` with `amannn/action-semantic-pull-request`, using the scopes from the git rule.
- **AC-10 Release workflow**: `release.yml` keeps working. Its pnpm version comes from `packageManager`, and its
  actions are SHA-pinned.
- **AC-11 Proof**: a test pull request that breaks formatting fails `check`; after the fix, it passes and merges
  through the queue. The run times of the `js`, `rust` and `native` jobs are recorded in this spec's verify notes.

## Build plan

1. Write `ci.yml` with the `changes`, `js`, `rust`, `native`, `desktop-bundle` and `check` jobs. **AC-1** to **AC-3**,
   **AC-7**
2. Add `renovate.json`, `deny.toml`, `codeql.yml`, the pnpm release age, and pin the actions in both workflows.
   **AC-8**, **AC-10**
3. Add the contributor files and `pr-title.yml`. **AC-9**
4. Show the owner the exact settings list:
   - branch protection and the required `check`;
   - strict status checks (branch up to date before merge);
   - approval for first-time contributors;
   - squash merge only, with the PR title as the default commit message;
   - Renovate and CodeQL enabled.

   Apply the list with `gh api` only after the owner approves it. **AC-4** to **AC-7**
5. Open the test pull request. **AC-11**

## Left out

- CodeRabbit: add it when outside pull requests arrive.
- Test sharding, remote caches and coverage: the suites are small.
- Size budgets: only `apps/web` has a download cost, and it is small.
- PR size bots.
- EAS builds on pull requests (see 0005).
