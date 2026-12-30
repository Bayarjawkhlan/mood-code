# @mood-code/protocol

The phone ↔ desktop protocol, defined once in Rust and shared with TypeScript.

- **Rust crate `mood-protocol`** (`src/`): the v1 envelope, commands, results, events and views. Feature `ts` adds
  ts-rs bindings; feature `crypto` adds the MCR1 handshake (`handshake.rs`) and the counter-nonce cipher
  (`cipher.rs`), pure functions over bytes with no sockets.
- **TypeScript package `@mood-code/protocol`** (`ts/`): `.` exports the generated types plus the version constants,
  capability strings and `ResultFor<T>`. `./client` exports the same handshake and cipher on tweetnacl, the WebSocket
  handshake driver, and a client with typed `request()` and event subscriptions. `./hidden` finds the characters a
  reader does not see, so both apps name them in what a person approves. Source TypeScript, no build step.

## Regenerating the TypeScript types

```sh
pnpm --filter @mood-code/protocol gen
git diff --exit-code packages/protocol/ts/generated
```

`gen` runs `cargo test --features ts export_bindings`, which writes one file per type to `ts/generated/`, then writes
`ts/generated/index.ts` and `ts/generated/fixtures.ts`. Commit everything in `ts/generated/`.

## Fixtures

`fixtures/*.json` hold an example of every command, result, event, envelope and handshake frame. The Rust tests
round-trip each one (parse, serialize, compare). `gen` copies them into `ts/generated/fixtures.ts` with `satisfies`,
so `tsc` fails when they drift from the generated types, and a node test checks that file still matches the JSON.

## Test vectors

`cargo test --features crypto` runs `write_vectors`, which writes `test-vectors/mcr1.json` from fixed keys: hs1, hs2,
k1, k2, both transport keys and sealed frames for a connect and a pair handshake, the 14 X25519 small-order points
every handshake slot must refuse, and base64url strings Rust accepts and rejects. The file is deterministic and
committed. `pnpm --filter @mood-code/protocol test` checks the TypeScript client against it byte for byte, in both
roles, then runs a full handshake and encrypted requests against an in-memory fake desktop.

## Key schedule

With `d`, `D` the desktop's ephemeral and static keys and `c`, `C` the device's:

- `k1 = KDF("mcr1/k1", DH(c,D) [‖ psk])` seals the hs1 payload.
- `k2 = KDF("mcr1/k2", DH(d,c) ‖ DH(D,c) ‖ DH(d,C) ‖ DH(D,C) [‖ psk] ‖ SHA-512(hs1))` seals hs2.
- The transport keys are `SHA-512("mcr1/session" ‖ k2 ‖ SHA-512(hs1 ‖ hs2))`: the first half device → desktop, the
  second desktop → device.

`KDF(label, x)` is the first 32 bytes of `SHA-512(label ‖ 0x00 ‖ x)`; `psk` is the pairing secret, in pair mode only.
Every DH output that is all zeros (a small-order point) aborts the handshake.

## Pairing link

`moodcode://pair#` followed by base64url (no padding) of the JSON `{ v, n, a, p, k, t, s, x }`: protocol version,
machine name, addresses, port, desktop public key, token id (16 bytes), pair secret (32 bytes), all base64url, and
the expiry in milliseconds. The data stays in the URL fragment so a browser never sends it anywhere.
`encodePairLink` and `decodePairLink` in `@mood-code/protocol/client` read and write it; the desktop writes the same
shape in `remote/pairing.rs`.

## Pairing a desktop by code

A desktop client pairs with a code instead of a QR: 16 characters from `ABCDEFGHJKLMNPQRSTUVWXYZ23456789`, shown as
`ABCD-EFGH-JKLM-NPQR`, single use, 5 minutes. `normalizePairCode` drops the dash and spaces and upper-cases it. The
token id is the first 16 bytes of `KDF("mcr1/code-token", code)` and the pair secret is `KDF("mcr1/code-secret", code)`;
pair mode then runs as usual. A client that has only the host sends the plaintext `{ "kind": "keyRequest" }` as its
first frame; the server answers `{ "kind": "desktopKey", k, n }` only while a desktop code is live, then closes. The
code has 80 bits because the token id in hs1 is an unsalted hash of it: anyone who sees hs1 can test guesses offline and
race the real client within the 5 minutes. Both screens still show the key fingerprints and the user compares them
before Allow. The desktop link `moodcode://desktop#` carries `{ v, n, a, p, k, c, x }` (`c` the code) and skips the key
request. Vectors are in `test-vectors/mcr1.json` under `pairCodes`.

Over SSH the client picks a random token id and pair secret and writes them to the other computer's data dir as a
grant; pair mode then runs unchanged through the forwarded port, and the server skips Allow for that token only.

A paired desktop (device kind `desktop`, capability `desktop.v1`) may send the `desktop*` commands, `fileWrite` (replace
an existing project file, at most `MAX_FILE_WRITE_BYTES`), `fileCreate`, `fileRename`, `fileTrash`, `fileTransfer` (copy
or move into a folder of the same project), `projectSearch` (find and replace in a project), `fileWatch` and `fileUnwatch`, `desktopTerminalOpen` (a shell in the home
folder), `desktopFolderList` and `desktopProjectAdd` (browse the home folder and add a project), `appUpdate` (run the
app's own updater) and `desktopUnpair` (the remote forgets this desktop's device record), and gets the `desktop*` events
and `filesChanged` (paths relative to the project, for a watched project). Their thread and project payloads are the
desktop app's own JSON (`unknown` in TypeScript): both ends must run the same app version, which the client checks at
`hello`. `ProjectView` and `ThreadSummary` carry `environmentName` when the desktop relays them from one of its
environments to a phone.

`ThreadSummary.turnSubThreads` is `{ running, started }` for what the thread's current turn started: the CLI's own
subagents today, and sub-threads the turn creates later, in the same two numbers. A desktop leaves it out when no turn
runs or the turn started nothing, and older desktops never send it, so a client treats a missing field as nothing to
show. `subThreadsRunning` stays for older phones.

`ApprovalView.truncated` is true when the desktop cut `detail` to fit: the client then says that the rest can only be read
on the desktop. An older desktop cuts without saying so.

A desktop that lists `newThread.v1` answers `newThreadOptions` (its provider accounts and their models, the choice a new
thread would start with, the project's branch) and takes `startThread` without a `projectId` (a thread with no
project), with a `choice` (account, model, effort; access stays the desktop's) and with `images`. A client checks the
capability before sending any of them: an older desktop refuses a `startThread` without a `projectId`.

A desktop that lists `promptImages.v1` takes `images` on `sendPrompt`, and a prompt with images and no text. An older
desktop ignores the field and sends the text alone, so a client checks the capability before offering to attach.

A desktop that lists `archive.v1` answers `listArchivedThreads` (its own archived threads, newest first; environments
keep theirs) and takes `archive` with `archived: false` or `true`. An unarchived thread comes back through the usual
`threadCreated` event.

A desktop that lists `unread.v1` takes `markUnread`: the phone marks a thread read when it opens it and unread by hand,
and the desktop's thread list follows. An older desktop answers `unknownCommand`, so a client checks the capability
first and keeps its read mark local.

A desktop that lists `serverSettings.v1` answers `getServerSettings` with the part of its settings a phone may see:
the default access level and model, its provider accounts (state, a masked email, the plan, whether it can sign in or
out) and the switches on its allow-list. `setServerSetting` changes one of them and answers with the whole view; the
desktop refuses a key or value that is not on its allow-list with `badRequest`. `accountAction` signs an account in
or out in a terminal tab on the desktop (signing in may need its browser there). Every change, from the desktop or any
phone, is broadcast as `serverSettingsChanged`.

A desktop that lists `usage.v1` answers `getUsage` (cost and processed tokens over a range, per hour for `24h` and per
day otherwise, and per provider) and `getUsageLimits` (each signed-in account's session and weekly windows).

A desktop that lists `pullRequests.v1` answers `listPullRequests` (GitHub pull requests of its projects' repositories,
its environments' included, 30 a page with a cursor, filtered by state, scope, labels, author and projects),
`getPullRequest` (body, checks, reviewers, activity and changed files with GitHub's patch per file) and
`actOnPullRequest` (merge with a method, approve, request changes, comment). It runs them with its own `gh`, so an
environment only answers `listPullRequestRepos` with its projects' repositories. Failures (`gh` missing or signed out,
GitHub turned off in its settings) come back as `invalidState` with a message the phone shows as it is. Times are
milliseconds since the epoch.

A desktop that lists `git.v1` runs git on a thread's folder (its worktree, else its project) with the same code as
its Git tab: `gitStatus` (branch, upstream, remote, ahead and behind, changed files with their line counts),
`gitDiff` (one file's unified diff against HEAD), `gitBranches`, `gitGenerateMessage` (its commit message
generator), `gitCommit` (every change or the chosen paths, then optionally push or push and open a pull request),
`gitPush` (sets the upstream when missing, never forced), `gitDiscard` (one file; an untracked file goes to the
Trash) and `gitSwitchBranch` (refused on a worktree thread). Everything but status, diff and branches is refused with
`invalidState` while an agent works in that folder.

A desktop that lists `inbox.v1` answers `getInbox` with its Inbox: the threads that need the user, are working, or
finished unread, as thread ids with a reason, grouped like the desktop's Inbox page, and the badge `count`. A client
joins the ids with its thread list. `inboxChanged` carries the whole view again whenever it changes. Marking a thread
read or unread is `markUnread`. A job that needs the user stands behind an entry of `needsYou` with its `jobId`, or is in
`jobs` when it has no thread there. `count` has each of them once. To list as many as `count` says, show these jobs and not
every card with the group `needsYou`: one whose agent works right now is under `working` with its thread.

A desktop that lists `schedules.v1` answers `listSchedules` (name, next run, paused or not, an unseen run, the last
run), `getScheduleHistory` (a schedule's runs, newest first), `runSchedule`, `setScheduleEnabled` (pause and resume)
and `markScheduleRead`. `schedulesChanged` carries the whole list whenever a schedule or one of its runs changes. A run
is a thread like any other, read and answered with the `threads.v1` commands; its `ThreadSummary` carries
`scheduleId`, and a client keeps such threads out of its thread list. Creating and editing them needs `automations.v1`.

A desktop that lists `composer.v1` gives a client what its message box has. `listComposerCommands` is the `/` menu of a
thread, or of a new thread with a project and an account. A `sendPrompt` or `startThread` whose text starts with `/`
runs when the first word is in that menu and gets `badRequest` otherwise; `/model`, `/permissions` and the like are
never in it. An entry with `inserts` puts text in the message instead: `readComposerCommand` returns it. `searchFiles`
finds files and folders for `@`, and `mention` is the text to insert. `getSuggestedPrompts` answers at once with what the
desktop shows; a guess that is still being made follows as `suggestedPromptsChanged` to watchers of the thread.
`listQueued`, `editQueued`, `removeQueued`, `moveQueued` and `sendQueuedNow` manage the queued prompts, and
`queueChanged` carries the whole queue. An older desktop refuses every text that starts with `/`.

A desktop that lists `threadChoice.v1` answers `getThreadChoice` with a thread's model, effort and access level, the
accounts it can use and `canChangeAccess` (false on a thread that only reads). `setThreadChoice` changes the model, the
access level or both. A change during a turn applies from the next one. `threadChoiceChanged` goes to watchers.

A desktop that lists `turnChanges.v1` puts `turnChanges` on a prompt whose turn is over: the turn's number and its
totals, with `files: 0` when it changed nothing. `getChanges` lists the changed files of one turn, of the whole thread, or not committed yet, and
`getChangePatch` returns one file's patch. `live` means the answer is of the folder as it is now, so it can change. No
git repository, or no snapshot of that turn, comes back as `invalidState` or `notFound`.

A desktop that lists `reviewNotes.v1` takes `sendReviewNotes`: notes on lines of a diff, sent to the thread as one prompt
in the words of the desktop's own review. The limits are in `ts/index.ts`.

A desktop that lists `threadActions.v1` takes `renameThread`, `pinThread`, `forkThread` (the whole chat, or up to the end of
a prompt's turn) and `rewindThread` (back to before a prompt, with the files or without). `ThreadSummary.actions` and a prompt's
`actions` say what is possible, so a client shows only that. A rewind returns the prompt it removed, to be edited and
sent again. `prompt` is null when only the files went back, and when the prompt was not the owner's own (its item has a
`request`): sending it again would make it the owner's, so a client must not offer the old text either. `filesRestored: false` with a `filesProblem` means the chat went back and the files did not.

A desktop that lists `bots.v1` lets a client use its bots; making one and editing its soul, skills, access and triggers
stay on the desktop.

- **List.** `listBots` answers with one `BotView` per bot in the order of the desktop's rail, and `botsChanged` replaces the
  whole list. Texts such as `activity` are in the desktop's language.
- **Threads.** `ThreadSummary.bot` says which bot a thread belongs to and its role. A `chat` or a `look` is missing from
  `listThreads` and comes with `listBotThreads`; a `worker` is a thread of its project and stays in `listThreads`. All of
  them take the `threads.v1` commands by id, and `threadCreated`, `threadUpdated` and `threadRemoved` carry them too, so a
  client files a thread by its `bot`, not by the list it came from. A look and a chat nobody has written in send events only
  to the clients that watch them, and `threadRemoved` to all, so ignore one for an id you do not know. When somebody writes
  in such a chat, `threadCreated` goes to every client, also to one that has it already. A new chat's `title` is empty until its first prompt names it. The Inbox lists chats by
  id, so a client joins it with both lists.
- **Home.** `getBotHome` is what the bot's page shows beside its threads. The desktop then sends `botHomeChanged` once,
  within about a second of an answer going out of date; a client that still shows the page asks again. That can come right
  after a client's own answer, when another client still had an older one. It asks again
  after `desktopStatus` says ready too, because a reloaded page forgets who asked. Asking also marks the suggestions as
  seen, as opening the page on the desktop does.
- **Faces.** A `drawn` face is drawn from `@mood-code/protocol/faces`: `FACE_DRAWINGS[character]` lists shapes in drawing
  order on a square of `FACE_SIZE`, each painted `skin`, `ink` or `paper`, and `faceColors(theme, color)` gives those three
  for a theme's terminal colours. A `picture` face has a `pictureId`; `getBotPicture` returns the image, to be kept until
  the id changes.
- **Whose work it is.** A `sendPrompt` in a bot's thread is the owner's. `handOverBotItem` works for whoever asked for the
  item, with their access, in a chat of its own; `answerBotTrigger` leaves the trigger at the access of the person who asked
  for it. In `BotHomeView.waiting`, `request` says whose work asks (null: the owner's) and `access` what it runs with; show
  both beside an approval. A user item with a `request` came from a person or a trigger: show `request.text` instead of `text` when it is there.
- **Proposals.** A trigger with `proposedBy` has its whole `prompt` and a `fingerprint`. Approving it sends that
  `fingerprint` back; without it, or when the trigger changed since, the answer is `invalidState` and the client asks for
  the home again and shows the new text. Turning it down needs none.
- **Suggestions.** `startBotSuggestion` can be sent again when its answer was lost: it returns the same chat and text until
  somebody writes in that chat, then `notFound`.
- **Refusals.** `notFound` for a bot, item, suggestion or trigger that is gone. `invalidState` for `settle` on a home chat,
  `snooze` and `archive` on any chat, everything but reading and `interrupt` on a look, handing over an item that is closed
  or being worked on, turning a trigger on that waits for approval, answering one that does not, and looking around while
  another bot does or over 85% of the usage window is used.

A desktop that lists `jobs.v1` lets a client run its job board. The project's recipes, check command, landing mode and
branches are set up on the desktop only. Every text (`label`, `text`, `title` of a look) comes in the desktop's language.

- **Board.** `getJobBoard` answers with every job that is not finished, the newest finished ones and the board's `state`:
  the factory, the counts, one entry per project with jobs and what happened while nobody was there. `omitted` counts the
  cards that did not fit. `listFinishedJobs` pages through the finished jobs and `searchJobs` looks in all of them. A card
  has its `column` and `group`, and `sort` orders cards inside one, lowest first. `counts.needsYou` overlaps with
  `counts.waiting`. A card in no known project has `projectId: null`. `askedBy` on a card says whose access the job runs with,
  as in its detail.
- **Events.** `jobsChanged` carries only the cards that changed, the ids of deleted jobs in `removed`, and the whole `state`
  or null when it is the same. Put a card in by its `id`; it may be a finished job older than any the client has. A big
  change comes as more than one event. After `getJob` the desktop sends one `jobChanged` when the rest of that answer goes
  out of date, at most one a second, and then waits for the next `getJob`; a change of the card alone comes with
  `jobsChanged`. Ask for the board and the open job again after `desktopStatus` says ready.
- **What can be done.** `card.actions` lists what the desktop offers now and `card.main` its main button. Show nothing
  else. `answer`, `pickProject`, `queue`, `when`, `askChanges` and `ship` open something on the client: the
  thread's question, `editJob` with a `projectId`, `queueJob`, `getJobWhen`, a text box, and `gitCommit`, `gitPush` and
  the pull request of the job's `threadId`. The others are an `act` of `actOnJob`.
- **Looks.** `start`, `stop`, `takeAsIs`, `finish`, `throwAway`, `merge` and `delete` ask first. `previewJob` returns the
  desktop's own question: its `title`, `lines` to show, `facts` for the buttons, and an `id`. The act carries that id back
  as `lookId`. The desktop looks again before it acts. When anything moved it does nothing and answers
  `{ done: false, look }` with the new question, which has to be shown and confirmed again. A look is kept for 15 minutes,
  and an unknown one is `invalidState`. `start` and `delete` can be sent without a `lookId`: they go through when the
  desktop would ask nothing, and otherwise answer with the look. A `finish` look without lines needs no question.
- **What is lost.** `loss` names the branch, its commits, the changed and the ignored files that would be deleted, and
  other threads that share the worktree. `null` means there is nothing to lose, or that Git could not read the worktree;
  `lines` says which, and an unread worktree cannot be deleted. `stop` says with `loses` how much goes:
  `nothing` keeps the worktree, the others are possible only when `worktreeText` or `branchText` is there. `finish` deletes
  the work only with `deleteWork: true`, possible when `deleteWorkText` is there. If any file or commit is another one
  after the yes, the work is kept.
- **Merging.** `merge` repeats the look's `proof.commit`, `target` and `asIs`; one that is not in the look is `badRequest`. `asIs: true` means the desktop would merge only after a warning: the check or the review
  its recipe asks for did not pass, is missing or is old, or files are in no commit. `canMerge: false` has the reason in `lines`, and
  `canLetAgentMerge` offers the agent for a conflict. `done: true` means that the merge has begun. How it went comes with
  the card and with `state.projects[].lastMerge`. `previewJobsMerge` and `mergeJobs` do the same for every ready job of a
  project, or for one collected `branch`. `going` lists each job with its commit. While a job is merged or waits for its
  turn, `cancelMerge` is its only action, and none is left once the branch moves. When the job's branch is not the one that
  was confirmed, the merge stops with that reason on the card, and `merge` with a new look starts another.
- **Undo.** `queueJob` and some acts answer with an `undoId`; `undoJobMove` takes the job back while nothing else happened
  to it, for 15 minutes and until the desktop switches phones off. It is null when there is nothing to take back, as for a
  job that started at once because there was room, or a deleted job that had images: that `delete` asks first. A merge is
  taken back with `undoJobsMerge` and the `commit` of `lastMerge`, as long as the target still ends in it.
  `keepJobsMerge` says that it stays.
- **Whose work it is.** A job that somebody else asked for has `askedBy` with their name and access, and runs with that access
  through every step. Nothing in these commands raises it. `startAsMine` is the one way to run it with the owner's
  access, it needs the look with `canStartAsMine`, and a client shows it as a separate button. `textBy` names who wrote the
  text when it was not the owner; `editJob` cannot change either.
- **Choices.** A client picks the account, model and effort (`choice`, from `newThreadOptions`), never an access level.
  `queueJob` takes `runsOnAuto: true` only when `getJobWhen` says `canRunOnAuto`. The project cannot change once the job
  has a thread.
- **When.** `getJobWhen` has the waves, the jobs it already waits for and two times to offer. `queueJob` takes the next free
  place, a wave, other jobs, or a time at most a year ahead.
- **Changes.** `getJobChanges` lists the files and commits of a job at one `commit`, and `getJobChangePatch` returns a file's
  patch at that commit, so a patch always belongs to the list. `askChanges` takes a text, `ReviewNoteInput` notes, or both.
- **Checks.** `check.asksFor` means that the project's check, or a file it runs, is not yet allowed. `allowCheck` sends its
  `tree` and its `at` back and allows only what `check.inputs` showed. Without Git `tree` is null, and `at` alone says which
  files were shown. The command itself is allowed on the desktop only.
- **Adding.** `readJobList` splits a pasted list as the desktop does, without adding anything. `addJobs` adds up to 100 jobs or
  none. `addJobFromThread` makes one from a thread and `addJobFollowUps` from the follow-ups of a hand-in, by index, with the
  `at` of that hand-in. `handIn.addedFollowUps` has the indexes of those that were made into jobs, here or on the desktop.
- **Sending again.** `addJobs`, `addJobFromThread`, `addJobFollowUps`, `copyJob`, `addJobsFromIssues`, `queueJob`, `undoJobMove` and `actOnJob` take
  a `requestId` of up to 64 characters. Make a new one for each thing the user does, and send the same command with the same
  id again only when no answer came. For 15 minutes the desktop then gives the first answer, or waits for it, and does
  nothing twice. An id that belongs to another command is `badRequest`. Without an id a retried `addJobs` adds the jobs
  again.
- **Refusals.** `notFound` for a job, thread, project or merge that is gone. `invalidState`, with a sentence to show, for an act
  that is not offered now, a project without Git where Git is needed, a second merge in the same project, and a project
  on an environment: a job can only be in a project that is open on this computer itself. `badRequest` for a value out of
  its limits, which are in `ts/index.ts`.

A desktop that lists `issues.v1` lets a client read issues through the desktop's own GitHub CLI and Linear key, and make jobs
from them. No token is sent.

- **Sources.** `getIssueSources` lists the GitHub repositories of the desktop's projects and the Linear teams it shows, with a
  problem for each side: `off`, `cliMissing`, `signedOut` or `failed`. Anything else is `notFound`.
- **List.** `listIssues` takes one source and a filter; `backlog` is for Linear, `comments` and `labels` for GitHub. `nextCursor`
  goes back as `after`. `total` is null when the source does not say, and `leftOut` counts issues that cannot be shown.
  `row.jobId` is the job already made from an issue.
- **One issue.** `getIssue` returns the text, the last comments and `prompt`: the text the desktop would put in a new thread. To start one,
  send it with `startThread`. `own: false` means that somebody else wrote the issue, so show that before it is sent.
- **Jobs.** `addJobsFromIssues` makes jobs in `projectId` from up to 50 issues; the GitHub ones must be of one repository.
  The desktop remembers the project for a Linear team, as `IssueTeam.projectId`. `already` counts the issues that have a job,
  `failed` lists those that could not be read, and `problem` says why. A job from somebody else's issue has `textBy`.

A desktop that lists `automations.v1` lets a client make and change automations (the schedules of `schedules.v1`). Texts such as
`sentence` and `problem` are in the desktop's language. Every way to run or change one is a command of the desktop's own.

- **Reading.** `getAutomation` returns the `draft` as the editor holds it and its `version`. `hasCheck` says that a command
  runs before the agent, `allowedRules` counts what its runs may always do and `webCallToken` says whether the token exists.
  The commands and the token itself stay on the desktop. `ScheduleView.when` is the line for a list, and
  `listSchedules.allPaused` says that all of them are held back.
- **Making.** `newAutomationDraft` gives an empty draft or a template from `listAutomationTemplates`. A template with a
  `check` runs that command on the desktop: show it whole and send the `templateId` with `createAutomation`. No other command
  can be added. `environments` are the choices for `runsOn`; one with `canRun: false` cannot be picked.
- **Editing.** `reviewAutomation` says what is wrong (`problem`), when it would run and how many always-allowed rules a save
  drops (`losesRules`; ask before that). `saveAutomation` needs the `version` it was read with. When the automation changed
  since, or another save came first, the answer is `invalidState`: read it again. Keep each trigger's `id`. The access level in the draft is the owner's pick.
- **Testing.** `testAutomation` runs the draft at once with its access, without saving the changes, and answers when the run has begun. A
  new one is made first, paused, so its id comes back; go on with `saveAutomation` for that id.
- **Proposals.** A notice in a transcript with a `proposal` is an automation that an agent wants to make, change, delete or
  run. `getAutomationProposal` returns all of it; `exact` details are commands or instructions, to be shown letter by letter,
  and `risky` ones need a mark. A yes sends the `fingerprint` back, a no needs none. `invalidState` means that it changed or was
  answered: read it again. An `improvement` works the same with `answerAutomationImprovement`.
- **Sending again.** `createAutomation`, `testAutomation` and `duplicateAutomation` take a `requestId`, as in `jobs.v1`.
- **Bots.** `listBotTriggers` lists the triggers of every bot. They are switched and answered with the `bots.v1` commands.

A desktop that lists `projects.v1` lets a client add, change and remove projects. `projectsChanged` carries the whole list.

- **List.** `ProjectView.hidden`, `icon` and `pictureId` are new. `icon` is a name from `PROJECT_ICONS`; `getProjectPicture`
  returns a small version of the picture, to be kept until the id changes. `listProjects` has hidden projects too.
- **Adding.** `listFolders` lists one folder of the home folder, `""` being home itself. Folders that start with a dot and links
  are left out and refused. `addProject` takes a path in that form; `isNew: false` means it was a project already. Both take an
  `environmentId`.
- **Changing.** `changeProject` makes one change at a time. A project on an environment can only be hidden or shown here.
- **Removing.** `previewProjectRemoval` returns the question and `removeProject` takes its id as `lookId`. `done: false` comes
  with a new question. The folder on the disk is never touched, but the threads leave Mood Code.

A desktop that lists `worktrees.v1` lets a client look after the worktrees of its threads.

- **List.** `listWorktrees` returns those that exist and the `removed` ones that can come back. `withSize` measures the
  folders, which can take long, so ask for it in a second request. No event follows a change: ask again after an act.
  `ThreadSummary.worktree` says where one thread works.
- **Removing.** `previewWorktreeRemoval` names what is lost. Show all `lines`, and ask once more with `confirm` when it is
  there. `losesWork` asks for Face ID. `removeWorktree` looks again and answers `done: false` with the new question when
  anything moved, also when as many other files are there now. A branch with commits that are not merged is kept. `loose`
  has the commits that are on no branch and go with the worktree. `unmergedUnknown` means that Git could not compare the
  branch with its base, so `unmerged` is no number to show. A worktree that Git cannot read is `invalidState`.
- **Merging.** `previewWorktreeMerge` and `mergeWorktree` bring the commits into the base branch. `deleteBranch` needs
  `removeWorktree`. After a conflict nothing is merged and the answer is `invalidState` with the reason. `problem` in a good
  answer says why the worktree stayed, and `branchDeleted` that the branch went too. A look counts once and only for the
  commits both branches had: after any answer but a lost one, ask for a new look. With `removeBlocked` the worktree is not on
  its branch, and `removeWorktree` is refused with `invalidState`; the merge alone works, with the same look. A squash runs
  the project's hooks, so an answer can take 7 minutes. `mergeWorktree` takes a `requestId`, as in `jobs.v1`: send it again
  with the same id when no answer came. `mergeIntoParent` is for a thread whose `worktree.intoParent` is true, and
  `invalidState` for any other.
- **Keeping.** `keepWorktree` protects one from every cleanup, and `bringBackWorktree` makes a removed one again.

A desktop that lists `search.v1` searches for a client.

- **Threads.** `searchThreads` looks in titles and in what the user and the agent wrote, archived threads and bot chats
  included. `match.itemId` goes to `getTranscript` as `around`, with its `subThreadId`; `after` then pages to newer items while
  `hasNewer` is true. A page can have few hits, or none, and still a `nextCursor`. A new search of the same client ends the one
  before with `invalidState`. Threads on an environment are found by title. Search their text with an `environmentId` from
  `environments`, one request each, and drop a thread that is already in the list. `client` is for a desktop that passes a
  search on, here and for files: it names the phone, so that two phones do not stop each other. A phone leaves it out.
- **Files.** `searchInFiles` is the desktop's search in a project. The client counts `searchId` up; a newer search or
  `cancelSearchInFiles` ends the one before, which then answers `stopped: true`. So does closing the connection. A file that
  a link leads to outside the project is not in the answer; `leftOut` counts it.

A desktop that lists `sessions.v1` finds sessions that the agents' own command lines kept on the desktop.

- **List.** `searchSessions` returns them newest first, with a `snippet` for a query. `total` and `counts` are over all
  sources, also when `source` asks for one. `indexing: true` means that the desktop
  still reads new ones: ask again after a second or two. The sessions of an environment are not listed.
- **Reading.** `getSession` returns the newest page of the text, and older ones with `before`. It takes only a session
  that `searchSessions` returned since the desktop's window was opened; anything else is `notFound`.
- **Importing.** `importSession` makes a thread. `resume: true` goes on in the same session and needs `canResume`.
  `isNew: false` returns the thread it was imported as before.

A desktop that lists `simulators.v1` lets a client watch and tap one of its simulators or emulators.

- **List.** `listSimulators` returns iOS and Android devices. `notes` says what the desktop lacks for a platform, in its own
  words; it is left out when nothing is missing. `usedBy` names the agents whose running turn used the device: say so, and
  do not block. No event follows a change, so ask again when the list is shown and after an act.
- **Booting.** `openSimulator` answers once the device has booted, at once when it is booted already. A first boot can
  take minutes, and the client waits 7. The device's window opens on the desktop. `shutDownSimulator` ends what an agent or
  the owner does there, so ask first.
- **Watching.** `watchSimulator` takes a booted device and replaces the device that this connection watched before. `maxSide`
  is the longer side in pixels, 320 to 1600, and 1100 without it. Pictures come as `simulatorPicture` events with a JPEG in
  base64. The next one is made only after the last arrived, and never one that is equal to it. While the screen is still,
  `simulatorUnchanged` comes every 2 seconds. When neither came for 5 seconds, say that the picture is old. The first
  picture can take some seconds.
  A newer `watchSimulator` or an `unwatchSimulator` wins over one that is still opening, which then answers `invalidState`.
- **The end.** `unwatchSimulator`, closing the connection or a revoke stops it at once: send it when the app goes to the
  background. `simulatorWatchEnded` says that the desktop stopped: `shutDown`, or `failed` with a `message`. Inputs are refused
  from then on.
- **Input.** `sendSimulatorInput` goes only to the device that is watched, after its first picture. Places are fractions of
  the picture from its top left corner, 0 to 1. `text` goes into the focused field, up to 1000 characters without control
  characters. `key` is `home`, `back`, `enter`, `lock` or `unlock`. `openUrl` takes `http`, `https` and an app's own `scheme://`;
  `file:` and other local schemes are `badRequest`. The answer comes when the device has done it, and a new picture
  follows. Inputs run in order, so do not send the next swipe before the last was answered.
- **Waiting.** An input takes 1 to 8 seconds. The very first one on a computer downloads and builds the tool that does it,
  which can take minutes, so the client waits 10. At most 8 inputs wait; one more is `rateLimited`.
- **Refusals.** `notFound` for a device that is not in the list, `invalidState` with a sentence to show for one that is not
  booted, not watched, busy, or that cannot take input (`takesInput: false`: a watch, a TV or a headset). It is busy too
  while an agent has it with another app than the one in front: on iOS only `home`, `lock` and `unlock` work then. No link
  opens while an agent has the device.

A desktop that lists `agentSettings.v1` has `agents` in `ServerSettingsView`, more keys in `toggles`, and five more kinds of
`SettingChange`. Every change goes through `setServerSetting` and answers with all settings, and `serverSettingsChanged`
carries them when they change elsewhere.

- **Keys.** The new switches are `autoSettleKeepOpenPr`, `settleMerged`, `suggestPrompts`, `threadTitles`, `keepAwake`,
  `subThreadsOtherProviders`, `subThreadsAutoClose` and `coordinatorsApprove`. `numbers` has `autoSettleDays`,
  `worktreeInactiveDays`, `worktreeSettledDays`, `subThreadsMax` and `subThreadDepth`, each with its range. `picks` has `mergeWith`,
  `worktreeWhenSettled` and `agentCredits`, each with its options. Show the keys you know and take ranges and options from the
  answer.
- **Lists.** `fallbackChain` and `snoozePresets` send the whole list. In the chain an account is there once, and a step whose account
  was turned off or removed may stay. `addable` are the accounts that can be added. The desktop sorts snooze options soonest
  first; send at least one and no two the same. Put the list that you showed in `seen`, as it came: when another one is
  stored by now, the answer is `invalidState` and nothing changes. Then get the settings again.
- **Helpers.** `helper` sets who writes `threadTitles` and `commitMessages` and who does `jobReviews`, from the role's
  `choices`. `providerId: null` is the usual one, and then `model` is null too. A command without a `model` clears it.
- **Models.** `listAccountModels` returns all models of an account in its order, hidden and custom ones too. `setAccountModel`
  makes one change and returns the new list. `favorite` and `hidden` set a state, so they can be sent again; `moveUp` and
  `moveDown` cannot. No event follows. A model for the chain or a helper is one of these ids.
- **Refusals.** `badRequest` with a sentence for an unknown key, a value out of range or a model that is not in the list. Paths,
  commands, tokens, environment variables and texts for an agent are not in any answer and cannot be set.

A desktop that lists `push.v1` can notify a phone that is not connected ([ADR 0032](../../docs/adr/0032-a-notification-names-nothing.md)).

- **Turning it on.** `registerPush` takes an Expo push token and the events: `finished`, `needsInput`, `failed`, `usageLimit`. It
  replaces what this device had, and answers with the events. Send it again when the token or the choice changes, and after
  each connect when `getPush` says `registered: false`: Expo may have said that the token is gone. An empty list keeps the token
  and sends nothing. `unregisterPush` removes the token. No answer contains a token. A desktop client gets `badRequest`.
- **What arrives.** A `body` of "A thread needs you", "A thread finished" or "A thread failed", no title, and `data: { id }`.
  Never show or trust anything else in a notification.
- **Opening it.** Connect, then send `openPush` with that id. `target` is a `thread`, a `job`, or `jobs` for the board. After a
  day, or when the desktop was restarted, it is `notFound`: open the list. The thread itself may be gone too.
- **When.** Only while mobile connections are on, 3 seconds after the event, and dropped when the phone is there: it connected
  since, or it answered the ping that the desktop sends with each event. A new one about the same thread replaces the old one.
  At most 20 an hour for each phone, and 20 more for `needsInput`, which the others never use up.
- **Going to the background.** iOS keeps an app answering for some seconds after it left the screen. Send `setAppActive` with
  `active: false` when it leaves, before the connection ends: from then on the phone counts as away. Send `active: true` when
  it comes back on the same connection. A new connection starts as active. A desktop client gets `badRequest`, and a desktop
  from before this answers `unknownCommand`, which the phone ignores.

## Files and databases (`filePieces.v1`)

- **Pieces.** `filePiece` reads at most 256 KiB of any file in a project, as base64. Ask for the next piece when you have
  the last one. `maxBytes: 0` answers with `size` and `modifiedMs` alone. When one of the two changes between pieces, the file
  changed: start again. A piece waits on the desktop until nothing else has to go out. More than 8 waiting pieces get
  `rateLimited`.
- **Databases.** `databaseTables` and `databaseRows` read a SQLite file on its computer, at most 200 rows at a time and with
  cells cut at 500 characters. Views and virtual tables are left out.
- **Paths.** The same rules as for `fileRead`: inside the project, no link that leads out of it.

## Plaintext signals are advisory

WebSocket close codes (4403 included) and `hsError` frames travel in plaintext, so anyone on the path can forge them.
A client shows them, retries later, and never forgets a desktop, drops its keys or falls back to an older protocol
because of one. A desktop that revokes a phone first sends the encrypted `deviceRevoked` event, then closes with
4403; only that event means the phone was revoked.

## What the desktop server must do

The crate gives pure functions; the server around them owns these rules:

- **Compare the stored key per device id.** Look up the device id from the connect payload and pass its stored key to
  `OpenedHs1::accept` as `Acceptance::Connect { stored_device }`, `None` when the id is unknown. Answer both failures
  the same way.
- **Unauthenticated until `hello`.** Before the first `hello` decrypts and checks out, the connection only accepts
  `hello`: no other command, no event subscription, no thread data.
- **A fresh ephemeral key per hs1.** Generate a new `StaticSecret` for every `accept`; never reuse or cache one.
- **Single-use pairing tokens with an expiry.** Remove a token the moment an hs1 names it, whatever happens next, and
  refuse tokens older than 5 minutes.
- **Re-check revocation on every dispatch.** A device revoked mid-connection loses access on its next command, not on
  its next connection.
- **Send revocation encrypted.** Send `deviceRevoked` on the open channel, then close with 4403.
- **Pre-auth caps and a rate limit.** Cap handshake frame size (`MAX_HANDSHAKE_FRAME_BYTES`), time out handshakes,
  limit concurrent unauthenticated connections and rate-limit handshakes per source address.
- **Never auto-downgrade.** Answer an unsupported version with `unsupportedVersion` and its range; never retry or
  accept an older protocol on the phone's behalf.
- **Never log secrets.** No keys, pairing secrets, tokens, QR links, DH outputs or decrypted payloads in logs or
  errors.

## Checks

```sh
cd packages/protocol
cargo fmt --check
cargo clippy --all-targets --all-features -- -D warnings
cargo test --all-features
pnpm --filter @mood-code/protocol test
pnpm --filter @mood-code/protocol check-types
```
