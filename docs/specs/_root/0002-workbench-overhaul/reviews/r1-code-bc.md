# code review, round 1 (phases B and C)
verdict: changes

Reviewed at HEAD 22e6498 (d77a00e^..HEAD).

## Findings
### F1 [major] Claude rewind/fork/fresh-start without a prompt yet breaks the session after a restart
where: src-tauri/src/agents/host.rs:44-45, 328-348, 531-541, 606-612; src/features/sessions/utils.ts:250-252, 627-647
evidence: the pending start lives only in Rust `SessionState.claude_start`; the frontend persists an externalId that
depends on it. Fork then quit → `--resume <fork uuid>` fails forever; edit-from-here on the first prompt and `/btw`
first likewise; plain rewind then quit → `--resume` restores cut turns (UI and CLI disagree, AC-B5).
fix: persist `pendingStart` on Session, pass it through `session_open`, clear on first turnDone; at minimum keep the
old resumable id until the first prompt.

### F2 [major] Edit from here: CLI rewound, failed file restore leaves chat uncut
where: src/features/sessions/utils.ts:591-601
fix: after a successful rewind always cut the UI; restore failure gets its own toast.error.

### F3 [major] Every streaming flush re-renders the whole transcript and re-parses all Markdown
where: src/routes/sessions/$sessionId.tsx:39, 120-127; chat-transcript.tsx:23-80; chat-items.tsx:44-71
fix: memo ChatItemView and a per-row wrapper with stable handlers; select slices separately.

### F4 [minor] Effort back to "Default" not applied to a live Claude process
where: src-tauri/src/agents/claude/protocol.rs:99-104; agents/claude/mod.rs:257-266
fix: send an explicit reset (`effortLevel: null` or the model default).

### F5 [minor] Interrupt error after a successful send marks a running turn failed
where: src/features/sessions/utils.ts:421-424
fix: separate .catch with toast.error; leave turn state alone.

### F6 [minor] "Revert files too" says "not a git repository" whenever there is no checkpoint
where: src/routes/sessions/$sessionId.tsx:157; sessions/utils.ts:403-406, 643-644
fix: "No file snapshot for this prompt" unless checkpointCreate returned null; toast when checkpoint creation fails.

### F7 [minor] Queue edits and drags race with draining
where: prompt-queue.tsx:29, 44, 48-53; sessions/utils.ts:469-473, 522-529
fix: move by id; an edit committed after its item was sent re-queues or toasts.

### F8 [minor] Edit from here leaves orphaned sub-sessions
where: sessions/utils.ts:601; session-header.tsx:66-82
fix: filter subSessions like forkSession does.

### F9 [minor] Removing an added account strands sessions using it
where: models/store.ts:79-91; sessions/utils.ts:50-53
fix: block removal while sessions use it, or move them first.

### F10 [minor] `/btw` offered in Codex sessions, then refused
where: session-composer.tsx:55; sessions/utils.ts:547-550
fix: add the entry only for claude sessions.

### F11 [nit] Duplicate parseChoice, hand-written access list, provider from id prefix
where: persist.ts:153-163; models/utils.ts:155, 195-205; sessions/utils.ts:33

### F12 [nit] Descriptive comments
where: edit-from-here-dialog.tsx:18; models/types.ts:37; models/utils.ts:46, 86; editor/store.ts:11;
editor/utils.ts:414; formatter/types.ts:4; settings/types.ts:40; terminal/constants.ts:7; sessions/utils.ts:688;
lib/ipc.ts:220-221

### F13 [nit] Unformatted line models/utils.ts:68

### F14 [nit] Account removal Undo: no error surface, partial restore
where: settings/components/accounts-section.tsx:71
