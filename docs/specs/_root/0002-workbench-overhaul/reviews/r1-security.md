# security review, round 1 (phases B and C backend)
verdict: changes

Reviewed at 962138d: `src-tauri/src/**` added by spec 0002, `src/lib/ipc.ts`, `src-tauri/capabilities/default.json`.
Context: `read_file`/`write_file` and `terminal_open`'s `shell` already give a compromised web view code execution, so
web-view-only traversal and injection rank minor or nit. The majors need no web view compromise.

## Findings
### F1 [major] Saving a file runs a binary committed to an untrusted repo
where: src-tauri/src/formatter.rs:166-168, :412-418, :463-466; format on save default on; editor/utils.ts:205
evidence: `resolve_web` takes `node_modules/.bin/prettier|biome` checking only `is_file()`. A cloned repo committing an
executable `node_modules/.bin/prettier` runs on ⌘S with no prompt. (Agent sessions with `claude -p` in the project also
run its `.claude/settings.json` hooks without the trust dialog; same as running the CLI there.)
fix: treat git-tracked `.bin` entries as missing; require the `.bin` entry to be a symlink resolving inside
`node_modules/`. Per-project trust is a later design decision.

### F2 [major] Prompt injection in a staged diff can leak a secret into a pushed commit via the Codex message path
where: src-tauri/src/git.rs:828-844, :870-876; features/git/utils.ts:169-174; `gh pr create --fill` git.rs:910
evidence: Claude path disables tools; Codex path only `--sandbox read-only`, which can read any file and runs shell
without approval. Commit & push without "edit first" ships the message.
fix: run Codex with no shell tool for this call; if not possible, always route Codex-generated messages through the
draft editor.

### F3 [minor] Timeouts kill only the direct child
where: formatter.rs:683, :736, :777-779; git.rs:134, :158-163
fix: `.process_group(0)` + `killpg` on timeout; `curl --proto '=https' --tlsv1.2`.

### F4 [minor] Provider session ids reach file paths and CLI flags unchecked
where: agents/host.rs:201, :266-275; agents/claude/transcript.rs:17, :36-38; agents/claude/protocol.rs:73
fix: validate `resume_id` charset in `session_open`; pass `--resume=<id>`.

### F5 [minor] `git_file_versions` reads whole file and blob with no size cap
where: git.rs:615-616, :622
fix: check size against MAX_FILE_BYTES first; return "too large for a diff".

### F6 [minor] Voice download writes past the expected size before the checksum check
where: voice.rs:136-148
fix: abort when `downloaded > MODEL_SIZE`; reject a mismatched content length up front.

### F7 [minor] `voice_transcribe` lets the caller set the resample factor
where: voice.rs:171, :244-249
fix: reject sample_rate outside 8 000–192 000; cap decoded samples (~10 min).

### F8 [nit] No CSP
where: src-tauri/tauri.conf.json:28 (`"csp": null`); terminal.rs:103
fix: strict CSP; optionally limit `shell` to `/etc/shells` entries.

## Checked, no finding
Token handling (no Debug/Serialize, constant https URL, Authorization dropped on cross-host redirect, no logging),
git path checks and `--` separators, discard scope, checkpoint ref validation, branch-name checks, formatter argument
forms, single documented shell string, child-process cleanup for CLIs and PTYs, minimal capabilities, no direct fetch.
