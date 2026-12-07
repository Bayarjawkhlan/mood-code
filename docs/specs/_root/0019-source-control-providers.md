# 0019. Source control providers and the missing-git flow

**Date**: 2026-12-07
**Status**: Implemented
**UI**: yes

## Summary

Settings → Source control lists Git and the hosting tools Mood Code can drive (GitHub, GitLab, Forgejo / Gitea,
Azure DevOps, with Bitbucket shown as coming soon). Each row says whether its command-line tool is installed and
signed in, and has a switch; switching on a tool that is missing installs it in a terminal first. When Git itself
does not work, the Git tab and the settings page say so and offer to install it, and Mood Code stops calling git
instead of failing on every refresh.

## Context

The owner's requests of 2026-12-07 with T3 Code screenshots of its "Source control & issues" page:

- **R20**: "Add these source control settings. If the user hasn't installed that source control tool, add an install
  button, or make the on/off toggle show an install step the first time it's turned on (for example install GitLab,
  then turn it on), with 'Installing…' text next to the toggle. But no need for the issue trackers Linear and so on."
- **R21**: "Maybe the user can't use our git features because git isn't installed. Show an alert or something first:
  install git, and so on."

Today the GitHub CLI is probed in two places (`gh_status` for Create PR, the issues dialog's setup screen) and only
tells the user to run `brew install gh` themselves. Git is assumed: with no git, `git_status` fails, the store keeps
`status: null`, and the Git tab says "Loading git status…" forever. On macOS `/usr/bin/git` always exists, but
without Apple's Command Line Tools it is a stub that prints an `xcrun` error and asks macOS to show the install
dialog, so every spawn (each file-watcher refresh, each turn's checkpoint) can bring that dialog back.

Terms: **Source control provider**, **Git tool** in `GLOSSARY.md`. Depends on spec 0005 (Git tab), 0010 (issues),
and 0013's "Run in terminal" pattern (`openCommandTab`).

## Requirements

**User stories**:
- As a developer without the GitLab CLI, I want to switch GitLab on and have Mood Code install it, then turn it on.
- As a developer on a fresh Mac, I want Mood Code to tell me git is missing and install it, not to look broken.
- As a developer who doesn't use GitHub, I want to switch it off so Mood Code stops offering GitHub features.

**Acceptance criteria**:
- **AC-1 Page layout**: Settings → Source control has three groups: **Version control** (a Git row, with a rescan
  button in the group header that re-checks every row), **Source control providers** (GitHub, GitLab,
  Forgejo / Gitea, Bitbucket, Azure DevOps, in that order), and **Commits** (the existing commit-message settings,
  unchanged). No issue trackers (Linear, Jira).
- **AC-2 Provider row**: brand icon with a status dot (green signed in, amber installed but not signed in, grey
  missing or off), name, CLI version in monospace (`glab 1.135.0`), a badge when installed but signed out ("Not
  signed in"), and one line: "Signed in as ‹account›", "Installed. Sign in to use it.", "Not installed." with the
  install command, or the reason a check failed. Right side: **Install** (missing), **Sign in** (installed, signed
  out), then the on/off switch.
- **AC-3 Install**: **Install** opens a terminal tab named "Install ‹provider›" running the provider's command
  (`brew install gh`, `brew install glab`, `brew install forgejo-cli`, `brew install azure-cli && az extension add
  --name azure-devops`). Without Homebrew there is no Install button; the row links to the CLI's download page.
- **AC-4 Install on switch**: switching on a missing provider does not turn it on; it starts AC-3 and shows a
  spinner with "Installing…" next to the disabled switch. Mood Code re-checks when the terminal command finishes and
  every 4 s; when the CLI is found the provider turns on and a toast says "‹Provider› ‹version› is installed". If the
  command finishes and the CLI is still missing, or 10 minutes pass, "Installing…" clears and a toast says it was not
  installed. Switching on an installed provider turns it on at once. Switching off never uninstalls anything.
- **AC-5 Sign in**: **Sign in** opens a terminal tab running the CLI's own login (`gh auth login`, `glab auth login`,
  `fj -H codeberg.org auth login`, `az login`); the row re-checks when it finishes. Mood Code never stores a token.
- **AC-6 Azure extension**: `az` without the `azure-devops` extension shows "Needs the Azure DevOps extension" and
  Install runs `az extension add --name azure-devops`.
- **AC-7 Provider switch respected**: the switches persist in settings (`scmProviders`, default GitHub on, the rest
  off). With GitHub off the Issues button and **Create PR** are disabled with the tooltip "GitHub is off in Settings →
  Source control". The issues dialog's setup screen gets a **Source control settings** button.
- **AC-8 Git detection**: Mood Code finds `git` on the PATH and the usual Homebrew folders. On macOS, a
  `/usr/bin/git` with no developer folder from `xcode-select -p` is reported as "needs the Command Line Tools"
  without running the stub; otherwise `git --version` must succeed. Results: ready (version, path), or missing with
  a reason (not found, needs the Command Line Tools, broken with git's message).
- **AC-9 Git row**: ready shows `git version 2.54.0 (Apple Git-157)` and the path; missing shows the reason with
  **Install** and **Check again**.
- **AC-10 Missing-git alert**: when git is missing, the Git tab shows an alert instead of its content: title by
  reason ("Git needs Apple's Command Line Tools" / "Git is not installed" / "Git does not run"), one line on what is
  off, **Install** (`xcode-select --install`; with Homebrew also **Install with Homebrew**, `brew install git`), and
  **Check again**. Installing shows "Installing…" and re-checks every 4 s for up to 20 minutes; when git works the
  tab loads. The first time a run finds git missing, a toast says so with a **Set up** action that opens Settings →
  Source control.
- **AC-11 Degrade, don't fail**: with git missing, no git process is started. Git commands return "Git is not
  installed…" from a cached check; `checkpoint_create` returns "not a git repository" (no toast per turn), the branch
  switcher hides, and `issues_repo` returns none. **Check again** and a finished install refresh the cache.
- **AC-12 Isolation for tests**: in debug builds only, `MOOD_CODE_SIMULATE_NO_GIT=1` makes the git check report the
  Command Line Tools case, and `MOOD_CODE_FAKE_SCM_DIR=<dir>` looks up provider CLIs in `<dir>` first and swaps every
  install and sign-in command for one that writes a fake CLI (or its signed-in marker) there.

## Options considered

### Option 1: Frontend-only provider list, frontend-only git gate

Keep commands and checks in TypeScript constants and only gate git in components.

**Pros**: no Rust change.
**Cons**: the stub git is still spawned by the file watcher refresh, checkpoints and the branch switcher before any
component can gate it; the fake-install hook would live in the web view.

### Option 2: Rust owns detection and commands; a cached git check guards git commands

`source_control.rs` holds the provider table (binary, install, sign in), probes CLIs, and keeps the git check in
managed state that every git command consults.

**Pros**: one place for commands and the test hook; no stub spawns anywhere; status shape mirrors `formatters_status`.
**Cons**: every git command takes one more `State` argument.

## Decision

**Chosen option**: Option 2: Rust detects tools and guards git with a cached check; the frontend owns labels,
icons, the switch and the install flow.

**Decisions made without the owner** (asleep, full permission):
- **Providers**: GitHub, GitLab, Forgejo / Gitea, Azure DevOps, plus Bitbucket as a "Coming soon" row with no
  switch: Bitbucket has no official CLI and T3 Code uses a stored token, which Mood Code avoids. Cursor Origin,
  GitCafe and TanStack Source from the screenshot are left out: new hosts, `curl | sh` or `bun` installers, and
  sign-in flows that could not be verified. The table makes adding one a single entry.
- **Forgejo / Gitea uses `fj`** (Homebrew `forgejo-cli`); sign in targets Codeberg, the largest public Forgejo host.
  Other servers need `fj -H <host> auth login`, said in the row's tooltip.
- **Only GitHub has features today** (issues, Create PR). The other switches are stored and shown so the setting
  exists when their features land; their rows still install and sign in.
- **No switch on the Git row**: Mood Code's git features cannot work without git, so there is nothing to turn off;
  it shows Install / Check again instead, unlike T3 Code's read-only availability switch.
- **Install means Homebrew** for providers, never a `curl | sh` script; Git's first choice is `xcode-select --install`
  (Apple's own installer, needed by Homebrew anyway), with `brew install git` offered when Homebrew exists.
- **Install keeps Settings open**: the row shows "Installing…" with a **Show terminal** button, so the switch the
  user flipped stays in view; **Sign in** closes Settings because the CLI's login prompts need the keyboard.
- **The Install button and the switch do the same thing**: install, then turn on.
- **No per-project or per-environment scope** ("All projects / All environments" in T3 Code): Mood Code is one
  machine, and the switches are global.

**Implementation skills**: `tauri-v2` · `rust-async-patterns` · `shadcn` (`.agents/skills/`)

## Rationale

The stub-git dialog is the forcing constraint: it can only be prevented where processes start, so the check belongs
in Rust next to `git()`, cached so the per-second refresh path costs nothing. Install commands live with the probe
so the debug-only fake hook swaps both together and no real install ever runs in tests. Running installs in a
visible terminal tab (spec 0013's pattern) keeps password prompts, Homebrew output and failures in front of the user,
and the 4 s re-check covers shells without Mood Code's shell integration, which never report the command's end.

## Feature design

**Data model**: settings slice gains `scmProviders: Array<ScmProvider>` (enabled providers; default `['github']`),
parsed against the known ids. Transient (not persisted): the git tool status, provider statuses, and the providers
being installed.

**State transitions** (a provider row): `missing → installing → on` (CLI found) or `→ missing` (command ended without
it, or timeout); `off ⇄ on` when installed; `signedOut → signedIn` after Sign in.

**IPC**:

| Command | Inputs | Output | Errors |
|---|---|---|---|
| `git_tool_status` | force | `GitTool`: `{ type: 'ready', version, path }` or `{ type: 'missing', reason: notFound\|commandLineTools\|broken, detail, homebrew }` | |
| `scm_provider_status` | provider: `github\|gitlab\|forgejo\|azureDevops` | `{ provider, version, path, state, install, signIn }`; `state`: `missing`, `signedOut`, `signedIn { account }`, `needsSetup { detail }`, `unknown { detail }` | |
| `git_*`, `checkpoint_*`, `issues_repo` | unchanged | unchanged | "Git is not installed…" when the cached check says so |

**Value sourcing**:

| Action | Value | Source |
|---|---|---|
| Provider row | version | `<cli> --version`, first `n.n[.n]` token (`providers::parse_version`) |
| Provider row | account | `gh auth status` / `glab auth status` "account X" or "as X"; `az account show --query user.name -o tsv`; first line of `fj auth list` |
| Install / Sign in | command | the Rust table in `source_control.rs` (fake command under AC-12) |
| Git row | version | `git --version` minus `git version ` |
| Homebrew present | bool | `brew` found in the same folders |

**Key invariants**:
- Mood Code never installs, uninstalls, signs in or out by itself: every such command runs in a visible terminal
  tab the user started.
- With the cached check saying git is missing, no `git` process is spawned by a guarded command.
- The fake hooks are read only in debug builds (`cfg!(debug_assertions)`); release builds ignore them.

**Security model**: commands are constants or built from a test-only directory; no user text reaches a shell. No
tokens are read or stored; sign-in state comes from each CLI's own status command.

**Critical test scenarios**:
- Rust unit: version and account parsing from real `gh`, `glab`, `fj`, `az` outputs, verifies **AC-2**.
- Rust unit: git version parsing and the `xcrun` error classified as Command Line Tools, verifies **AC-8**.
- Rust unit: a missing CLI reports `missing` with the Homebrew command; the fake dir wins the lookup, verifies
  **AC-3**, **AC-12**.
- App (isolated debug build, fake dir): switch GitLab on → "Installing…" → fake CLI written → GitLab on with
  `9.9.9`; Sign in → signed in, verifies **AC-4**, **AC-5**.
- App (`MOOD_CODE_SIMULATE_NO_GIT=1`): Git tab shows the Command Line Tools alert, settings Git row shows missing,
  no git spawned, verifies **AC-9**, **AC-10**, **AC-11**.

## Build plan

1. Spec, glossary terms, **AC-1**–**AC-12**.
2. `source_control.rs`: git probe and `GitProbe` state, provider table and probes, fake hooks, unit tests,
   **AC-3**, **AC-5**, **AC-6**, **AC-8**, **AC-12**.
3. Guard git, checkpoint and `issues_repo` commands with `GitProbe`; clear messages, **AC-11**.
4. `ipc.ts` types; `features/source-control/` store, utils (install flow, sign in, polling), constants (labels,
   icons, links), **AC-2**–**AC-5**, **AC-10**.
5. Settings → Source control page: Version control, providers, Commits; `scmProviders` setting, **AC-1**, **AC-2**,
   **AC-7**, **AC-9**.
6. Git tab alert, launch toast, GitHub switch in Issues and Create PR, **AC-7**, **AC-10**, **AC-11**.
7. Verify in an isolated debug build (port 1447, temp data dir, fake dir, simulated missing git).

## Consequences

**Positive**:
- A fresh Mac gets a clear way to git instead of a stuck "Loading git status…" and repeated install dialogs.
- Installing and signing in to hosting CLIs no longer needs a trip to the terminal.

**Negative / tradeoffs**:
- Only GitHub has features; four switches control nothing yet.
- Homebrew is assumed for provider installs; without it the user follows a link.
- The cached git check can go stale if git is removed while the app runs, until **Check again**.

**Neutral**:
- Every git command takes a `State<GitProbe>`; `formatter::builtin` is now `pub(crate)` for its folder list.

## Follow-up

- [ ] `formatter::runInTerminal` and the provider sign-in tab file their tab under `shownKey`, which is null until the
  terminal panel has shown once, so the tab stays hidden; this spec's installs fall back to the active project key.

- [ ] GitLab merge requests and issues through `glab`, once the owner asks.
- [ ] Bitbucket, if a CLI appears or the owner accepts a stored token.
