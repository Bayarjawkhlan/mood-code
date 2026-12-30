# Glossary

**Project**: a folder on disk the user added. Has a name, a short name (one to three letters, from the name unless
set), a colour from a palette of twelve, an image or chosen icon, a pinned flag and optional new thread defaults
(model, effort and access level), all set in Settings → Projects. Its image is the favicon, app icon or logo found in
the folder when it was added; without an image or icon, its tile shows the short name on its colour.

**Archived project**: a project hidden from the project pickers and the rail's project filter; its threads are kept.
Restored from the Archived group in Settings → Projects.

**Hidden project**: a project kept out of the sidebar's list and shown under **Hidden projects** at its bottom. Its
threads, agents and notifications keep working, and pickers and search still find it, unlike an archived project.

**Branch row**: a foldable row in the sidebar for one checkout (a worktree, or the project's own folder) that holds the
threads working in it.

**No-project thread**: a thread not tied to a project; it works in its own scratch folder.

**Worktree**: a separate checkout of a project on its own branch (`mood/<name>`), made by git so an
agent's changes stay apart from the project folder and from other threads. Several threads can share one. Chosen as **New worktree** when starting
a thread, against **Main folder** (the project folder itself, on the branch it is on or one
you pick, which the folder then switches to).

**Unfinished merge**: a merge, rebase, cherry-pick or revert that Git has stopped and that is neither finished nor cancelled,
with or without conflicts left. A bar in the Git tab shows it. Avoid: broken merge, conflict mode.

**Unused worktree**: a worktree Mood Code made for a thread in which no file was changed and nothing was committed. Lists
leave it out, and it is removed with its branch once the thread is quiet. The next prompt brings it back.

**Provider**: an agent CLI the app drives: Claude (Claude Code), Codex (GPT), OpenCode, Gemini (Gemini CLI), Muse
Code, one of the other ACP agents, Ollama, or a custom agent. A configured copy of one (its own config folder, path, models)
is a **provider instance**.

**ACP agent**: an agent CLI Mood Code drives through its Agent Client Protocol adapter, as it does Gemini and Muse
Code: Cursor, Qwen Code, MiniMax Code, Grok, Kiro, Kimi, Cline and Pi.

**Ollama**: the provider that runs Claude Code on open models from an Ollama server, local or at the instance's
**server address**. Ollama itself is not an agent; Claude Code is.

**Custom agent**: an ACP agent the user adds by its launch command under Add provider → Add custom agent, with its
own name and icon. Avoid: user agent, external agent.

**Account**: one signed-in identity of a provider, tied to that provider's config folder. A provider can have several
accounts; usage limits are per account.

**Job**: a piece of coding work on the **Jobs** page. It has one main thread and, with Git, one worktree. Its column
follows what that thread is doing.

**Wave**: the jobs of one project that may run at the same time. The next wave starts when all of them are finished.

**Factory**: the part that starts waiting jobs by itself. Its switch reads Running or Paused; paused, it starts nothing
and lets running jobs finish.

**Hand-in**: what an agent reports when it thinks its job is done, point by point. The user, never the agent, finishes
a job.

**Recipe**: the stages a job goes through between its start and the user's review. **Auto**, the default, follows the job
kind.

**Job kind**: what sort of work a job is: Research, Small change or Code. It decides the job's stages when its recipe is
Auto. Avoid: job type, category.

**Stage**: one step of a job: Plan, Build, Check, Review or Fix. Avoid: phase, step.

**Builder**: the agent that does a job's work. Avoid: worker (a bot's sub-thread), implementer.

**Report**: the Markdown text a Research job hands in. Avoid: document, output.

**Check command**: the one command per project that Mood Code runs after a hand-in. The user confirms it; agents cannot
change it.

**Reviewer**: a fresh agent that reads a handed-in change, cannot write, and answers pass or changes. It runs on the
builder's own account unless the user picked another. Avoid: judge, checker.

**Landing branch**: a local branch that collects the finished jobs of one project and night, until the user merges it.

**Break down**: turning a goal into a draft list of jobs, written by an agent that can only read.

**Thread**: one conversation with one provider, shown as a row under its project in the **rail**. It belongs to a project or is a
no-project thread. Called a session before [ADR 0014](docs/adr/0014-session-renamed-thread.md); "session" now means
only the provider CLI's own session, which a thread keeps open and resumes by its id.

**Title**: a thread's name in the rail, its tab and on the phone. The first prompt's first line, until a small model
writes a better one. Avoid: thread name, summary.

**Small model**: the cheapest model of an account, for short jobs such as titles and commit messages: Haiku on Claude,
Luna on Codex.

**Turn**: one prompt from the user and everything the agent does in reply until it finishes, fails or is stopped.

**Tool call**: one use of a tool by the agent (a command, a file read, an edit, an MCP call), one row in the chat.
Avoid: tool card, tool box.

**Tool run**: the tool calls (and thoughts) between two agent messages in a turn. Two or more fold under a **run
summary**, the one line that words them ("Used Sentry, ran 2 commands and changed 1 file"); a lone call shows as its
own row. Avoid: batch, tool group.

**Kind**: the shared category a tool maps to (command, read, edit, search, web, task, MCP, other), which decides its
icon, verb and what its row opens.

**Thought**: a dimmed row holding the agent's thinking, inside the tool run it belongs to.

**Work fold**: the "Worked for <duration>" line a finished turn's in-between messages, thoughts and tool runs fold
under, leaving the final reply open. A turn that failed or asked the user something does not fold.

**Prompt cache countdown**: the timer beside a Claude thread's composer showing how long the provider's prompt cache
stays warm after the last turn, while a reply rereads the thread at the cached price.

**Queue** (waiting list): prompts the user sent while a turn was running; they are sent one by one as turns end.

**Suggested prompt**: a ready text for the composer that Tab offers when it is empty: the agent's guess of the next message,
or a text from its last reply. It is never sent by itself. Avoid: completion, autocomplete, follow-up.

**Sub-thread**: a thread another thread's agent started with `thread_create`. It is a full thread, listed under its
**parent thread** in the sidebar, and posts its final reply back into the parent. Avoid: child thread, worker.

**Coordinator**: a thread that has started sub-threads. Say "parent thread" where one is meant.

**Report**: how a sub-thread says it finished: completed, failed or blocked. Blocked also marks a sub-thread that never
started because one it waited for did not complete.

**Bot**: a named agent with a lasting identity: a handle (`@moss`), a soul, its own memory, its own chat, workers and
a home folder. Its chat is a thread that lives on the bot's page, not in the rail. Avoid: assistant, persona.

**Soul**: a bot's `SOUL.md`, who it is and how it works, sent to its agent at the start of every chat and worker.
**Bot memory** is its `MEMORY.md` and `memory/*.md`; both live in the Memory vault under `bots/<handle>/`.

**Bot template**: a ready-made bot in the gallery: a face, a soul, skills, triggers that start off and a first step for
its chat. Avoid: preset, persona.

**Face**: the drawn character or the picture that stands for a bot. Avoid: avatar, mascot.

**Bot skill**: a `SKILL.md` that belongs to one bot, in its folder under `skills/`. The skills in Agent Hub belong to
the agents.

**Bot file**: `<handle>.moodbot.json`, one bot to share: face, soul, skills, triggers and, if its owner wants, memory.

**Home chat**: the bot's first chat, where Message and scheduled triggers go. A bot can have other **chats** beside it:
new ones the owner opens and one for each GitHub issue or pull request someone asks it about.

**Board**: the list on a bot's Home of the longer work it keeps track of, made of **items** under Needs you, Working,
Waiting, Planned and Done. Avoid: tasks, tickets, kanban.

**Look around**: a bot's read-only turn in which it checks its projects on its own and leaves **suggestions**: work it
proposes, with the request that would start it. Avoid: heartbeat, scan, ideas.

**Worker**: a sub-thread a bot started for one piece of work, in one of the bot's projects and in its own worktree
when it changes code. It keeps its source (Chat, GitHub, Slack, Linear or a trigger) and requester. Only a bot has
workers; another thread's helpers are sub-threads. Avoid: job, task.

**Trigger**: what starts an **automation**, or gives a bot work, without anyone asking: a schedule or a GitHub event (CI
failing, a pull request opened, a label, and for bots a mention), and for bots a label or mention in Linear or a mention
in Slack. An automation can also start once, from a **web call** or after
another automation. A bot's trigger posts into its chat or starts a worker. A **starter trigger** came with a bot and
is off until the owner turns it on. Avoid: cron job, hook, webhook.

**Draft pull request switch**: the switch **Open a draft pull request** on one trigger, off by default, that lets Mood Code
put the files a run changed into one commit on a new branch on GitHub and open a draft. Avoid: auto-push.

**Web call**: a request to an address on this Mac, with a token, that starts an **automation**. Avoid: webhook, which
suggests an address on the internet.

**Channel**: where a bot can be reached: its Chat, GitHub (mentions of its handle on the repositories it listens on),
Slack and Linear (through its triggers). A place in Slack is a **Slack channel**. Avoid: integration, connector.

**Who can ask**: a bot's list of people whose requests it accepts, each with the most access they get and what they
may ask for. The owner in Mood Code is always on it, their GitHub and Linear accounts at Supervised. People from Linear
and Slack are known by their id there, not by their name; anyone else is ignored, checked by Mood Code before the agent sees a request.
Avoid: allowlist (in copy), whitelist.

**Requester**: the person a bot's request came from, kept on the turn, on every worker it starts and on the board items
it adds.

**Subagent run** and **side chat**: conversations inside a thread with their own page: a subagent the agent
delegated work to, or a question asked with `/btw` without interrupting the main conversation. The thread header
still groups them as "Sub-threads"; in new copy call them subagent runs and side chats.

**Fork**: a new thread that starts with a copy of another thread's history, whole or up to a chosen message.

**Rewind**: cutting a thread's history back to before a chosen prompt, and with **Restore files** resetting its
folder to that prompt's turn snapshot. **Roll back to start** is a rewind to the first prompt.

**Turn snapshot**: a hidden git ref `refs/mood/<thread>/turn-N` holding the thread folder's full state right before
turn N; `turn-0` is the start point. Avoid: checkpoint, backup.

**Music player**: the block in the sidebar that plays music, as one row or open as a **card**. Avoid: radio, FM, widget.

**Music folder**: the one folder on this computer whose audio files join the **playlist**. Avoid: library, import.

**Playlist**: the one ordered list the music player loops, made of the audio files in the music folder. Avoid: queue, station.

**Find sessions**: the **sidebar item** and dialog that search the sessions other agent CLIs on this Mac kept
(Claude Code, Codex, OpenCode, Cursor, Gemini CLI) by their prompts and replies, and import the chosen ones. It never
searches Mood Code's own threads. Avoid: history search, session import.

**Imported thread**: a thread made from another CLI's session by Find sessions. Its earlier turns are history only;
with **Resume in the same CLI session** the next prompt continues that session in its original folder, otherwise a
new session starts with the history as a hand-off. Importing the same session again opens this thread.

**Snoozed**: a thread hidden from the list until a chosen time.

**Settled**: a thread the user marked as done, that auto-settle found idle for the set number of days, or, when the
setting is on, whose pull request was merged; kept, but listed apart from active threads, in the **Settled list** at the bottom of the
rail that holds the settled threads of every project.

**Pinned thread**: a thread the user keeps in the **Pinned threads** section of the rail, above Projects, instead of under
its project. Settling, snoozing or archiving it takes the pin away; auto-settle leaves it alone.

**Pinned worktree**: a worktree, or a project's main folder, kept in the **Pinned threads** section with its threads
inside. No cleanup removes it.

**Compact card**: the two-line row of a pinned or settled thread: project icon and title, then worktree and agent. Not
the **hover card**, and not the Card preset of **row layout**.

**Archived thread**: a thread the user hid from the rail without deleting it; its history is kept. Unlike a
settled thread it is not listed at all, only in Settings → Archive, where it is restored or deleted.

**Unread thread**: a thread whose finished turn the user has not opened yet, or one marked unread by hand; it shows
a blue dot until opened.

**Row layout**: what a thread's row in the **rail** shows and on which of its three lines, arranged under **Customize
rows**. **Card** is one of its presets, not the **hover card**.

**Hover card**: the small card beside a thread's row while the pointer is on it, with lines the user picks.

**Marks**: the short lines on the left edge of a thread's chat, one per prompt. The magnifier above them opens the list
of the user's own messages (in the UI: **My messages**) with a filter. In code: prompt rail.

**Find in thread**: searching one thread's messages, replies, tool calls and questions (in the UI: **Everything**). Not
**Find sessions**, which searches other CLIs, and not the editor's find.

**Agent credit**: a line an agent CLI adds to a commit or pull request to name itself, such as `Co-Authored-By: Claude`.
A line that names a person is never one.

**Rail**: the column at the far left of the main window with the search field, the **sidebar items**, the projects
and their threads, the computers, the usage meter and the footer buttons. Collapsed, it shows icons only. Not the
prompt rail, which belongs to a thread.

**Sidebar item**: one **page** link in the **rail**: Inbox, Threads, Jobs, Find sessions (a dialog, not a page),
Automations, Memory, Agent Hub, Pull requests or Plugins. A **pinned** item shows in the rail; the others are under **More**.

**More**: the rail item whose popover lists the sidebar items that are not pinned, each with Pin.

**Tab**: one entry in the title row: the Inbox tab, a **page** tab or a **thread** tab. A thread tab stays until
closed; the **splits** show the focused tab's thread beside others.

**Page**: Threads, Inbox, Jobs, Automations, Agent Hub, Memory, Pull requests or Plugins. Threads shows the splits; the
other pages fill the window right of the rail on their own.

**Setup**: the four screens (Look, Agents, First project and languages, Extras) a new install starts with, also opened
from Settings → General and the Help menu. Not a **Page**: it takes the whole window and has no tab. Avoid: onboarding,
wizard, welcome screen.

**Tour**: the guided look at Mood Code's features for a first-time user. It explains, while the **setup** asks for
choices. One step of it is a **stop**. Avoid: tutorial, walkthrough.

**Focus**: the working stretch of the pomodoro, counted down in the title row. Avoid: session, work mode.

**Break**: the resting stretch after a **focus**. A **long break** replaces it after a set number of focuses. Avoid: relax
time; "pause" only means stopping a focus for a while.

**Break layer**: the blurred, see-through cover over every Mood Code window during a **break**. Avoid: lock screen, modal.

**Activity monitor**: the panel showing how much memory and CPU Mood Code, its agents and its terminals use on this
computer, per project and thread.

**Open ports**: the panel listing the TCP ports programs on this computer are listening on, with the process behind
each; the ones started from Mood Code are grouped first.

**Workspace**: the old name of the Threads **page**, where threads are worked on in splits.

**Inbox**: the **page** whose list shows, across every project and environment, the threads that need the user
(approvals, questions, failed turns not yet opened), the ones working, and finished unread ones. It shares the
**Workspace**'s splits. Its count is Needs you plus unread.

**Usage**: how much of an account's rate-limit windows (5-hour, weekly, weekly per model) is left, and when
each resets.

**Usage limit stop**: a turn that ended because its account used up a usage window. The thread shows when the limit
resets and, if the user wants, resumes on its own a minute after.

**Snooze option**: one choice in the snooze menus, a duration ("In 3 hours") or a day and time ("Tomorrow 09:00"),
set in Settings → Threads.

**Active project**: the project of whatever the user focused last: a thread view or the project picker in the
right sidebar. The right sidebar, the terminal and the new-thread palette start from it. A no-project thread makes
its scratch folder the active location.

**Access level**: how much a thread's agent may do without asking. **Supervised** asks before commands and file
changes; **Auto-accept edits** applies edits and asks before anything else; **Auto** lets providers that support it
approve routine actions and asks for the rest; **Full access** never asks. Set per thread.

**Approval**: a question the agent asks before a tool runs, answered with allow once, allow for this thread, or deny.

**Question**: one to four multiple-choice questions the agent asks the user during a turn, each answered by picking
options or typing an own answer; the answers go to the agent together once the user submits them. Not an
**Approval**, which is only allow or deny before a tool runs.

**Project script**: a named command saved for one project (for example `pnpm dev`), run from the Scripts tab or its
shortcut in a terminal tab of its own.

**Saved prompt**: removed (spec `desktop/0059`). Prompts saved before are kept in `saved-prompts.md` in the app's
data folder.

**Command history**: the commands run in Mood Code's terminals, kept per project; a command run inside one project is
only suggested in that project. Outside any project, history is kept per folder.

**Split**: one thread view in the row of thread views on the **Workspace** and **Inbox** pages; there are as many as
fit at their minimum width. Clicking a thread shows it in the split focused last. A split holds only a thread.

**Right panel**: the editor groups with the bottom panel under them, between the splits and the right sidebar. Not
the right sidebar.

**Panel toggles**: the buttons at the top right of the main window, in this order: Open IDE window (only in the right
sidebar's header), bottom panel, right sidebar, open simulator. They sit in whatever is at the top right: the right
sidebar's header, the rightmost editor group's tab row, the bottom panel's tab row, or a thin strip above the splits.

**Editor group**: one side of the editor panel, with its own row of tabs; the editor has one or two. Not a split:
splits hold threads, editor groups hold files.

**Preview tab**: an editor tab in italics for a file opened with one click; the next file opened that way takes its
place. Each editor group has at most one, and it is never unsaved.

**Rendered view**: a file shown as what it is in its editor tab: the page, the table, the picture, the 3D model. The
switch in the tab row calls it **Preview**. Avoid: preview tab, which is the tab in italics.

**Code view**: the same file as text in the editor. The switch calls it **Code**. Avoid: source view, raw view.

**Preview card**: a file a turn made, shown small at the end of that turn. Its Open button opens the editor tab.

**Pinned tab**: an editor tab kept left of the others that only its own Unpin or Close removes.

**Problem**: an error or a warning in a file, from a language server, a linter or **Check the project**. Listed in the
right sidebar's Problems tab. Avoid: diagnostic, issue (which is an issue on a code host).

**Peek**: a small editor under the current line that shows another place in the code, such as where a function is defined.
Its text can be edited, and it is the same text as in the file's tab. Not a **preview tab**.

**Excerpt**: a part of a file shown in the tab that **Open in one editor** opens. Its text can be edited, and it is the
same text as in the file's tab. In the UI: the name of the list it came from, such as "Search: colors". Avoid:
multibuffer, snippet (which is a text the user can insert).

**Change marks**: the bars beside the line numbers where a file differs from the last commit. A click shows the lines from
before. Avoid: gutter, hunk.

**Bookmark**: a line in a file the user marked to come back to. It belongs to a window and follows its line. Not a **pinned
tab**.

**Snippet**: a piece of code the user puts in by a short prefix, with places Tab jumps to. Their own are in Settings →
Snippets. Not a **template**, which is a ready-made automation.

**Automation**: saved instructions an agent runs on its own when a **trigger** fires (or by hand) in a chosen folder, on this Mac
or another **environment**. It has a history of runs. A folder only gives the run its files; it does not tie the
run to a project. Avoid: schedule, routine. Code ids, routes and stored keys stay `schedules`.

**Automation run**: one thread started by an automation; listed only in that automation's history, never in the rail,
and in the **Inbox** only while it needs the user. Opened in a **run card**, which is not a split.

**Always allow**: a rule that lets one **automation** do one exact kind of request without asking. Avoid: whitelist.

**Run card**: the card beside the open automation on the Automations **page** that shows one **automation run**, headed by
its date and time. It cannot be split or dragged. Avoid: run split, thread detail.

**Template**: a ready-made **automation** the user picks when creating one.

**Memory vault**: small Markdown notes Mood Code keeps about the user and each project (`~/.mood-code/vault/`), listed
by label in index files; threads get the labels and read whole notes only when needed.

**Memory page**: the **page** that shows the **memory vault**'s notes by folder, opens one to read or edit, and
lists what agents changed lately. A note the user created or edited there is the user's, and the **memory curator**
leaves it alone.

**Project soul** (or just **soul**): the file `<project>/SOUL.md` in the **memory vault** that says what a project is, for
somebody who does not have it open. It has parts; agents keep them true when the core of the project changes, and the part
**From you** belongs to the user. A bot has a soul too, which says who the bot is. Avoid: project memory, summary, overview.

**Question to a project**: a **sub-thread** that an agent in one project starts to learn something about another. It can only
read there, and wears that project's picture. Avoid: cross-project query, consult.

**Memory graph**: the **memory vault** drawn as dots (notes) and lines on the **Memory page**. The **note graph** is the
same for one open note and the notes near it. Avoid: graph view, knowledge graph, mind map.

**Link**, **related**, **linked from**: a note links to another when it names it with `[[…]]` or a Markdown link. Two
notes that do not link but share a rare tag, a title or uncommon words are related. Linked from lists the notes that
link to the open one. Avoid: backlinks, references, connections.

**Memory curator**: the cheap model run that decides, strictly, what from an idle thread is worth keeping in the
memory vault, and where.

**Source control provider**: a code host Mood Code drives through its command-line tool: GitHub (`gh`), GitLab
(`glab`), Forgejo / Gitea (`fj`) or Azure DevOps (`az`). Each is switched on or off in Settings → Source control;
switching on a missing one installs its tool first. Not to be confused with an agent **Provider**.

**Git tool**: the `git` program Mood Code runs. It is **missing** when it is not found, when macOS has only the stub
that needs the Command Line Tools, or when it fails to start; git features are then off and the Git tab offers to
install it.

**Simulator**: an iOS simulator (Xcode's `simctl`) or an Android virtual device (the SDK's `emulator`) that Mood Code
lists in Settings → Simulators and opens in its own window, Simulator.app's or the emulator's, never in Mood Code's.
A thread's agent can drive a booted one with the simulator tools.
Not a **Device**: that word is kept for pairing a real phone.

**Speech model**: the on-device model dictation transcribes with, picked in Settings → Voice: Whisper Base, Small or
Large v3 Turbo, or Parakeet TDT v2 or v3. Avoid: voice model, dictation model.

**Dictate anywhere**: dictation that works in any app while Mood Code runs, started with one key and pasted into the
focused input. Avoid: global voice, system dictation.

**Voice pill**: the floating capsule that shows a dictation started from anywhere, with cancel, sound bars and stop. It
keeps a text that could not be copied until **Copy text**. Avoid: overlay, HUD, widget.

**Dictionary**: the names and terms in Settings → Voice that dictation spells the user's way, each with optional **sounds
like** words: what the speech model wrote instead. Avoid: vocabulary, custom words, glossary.

**Filler word**: "um", "uh", "ähm" and the like, left out of dictated text. Avoid: disfluency, hesitation.

**Permissions page**: Settings → Permissions, listing the operating system permissions Mood Code and the tools it
runs may need, with each one's status and a button to grant it. Avoid: privacy page, macOS permissions.

**Paired device**: a phone, or another desktop using this one as an environment, that the user allowed to control
Mood Code over the network, listed in Settings → Devices with its name, platform and key fingerprint. It reads and drives threads, terminals and project files until it is
revoked or the pairing key is reset.

**Environment**: a machine that runs Mood Code's backend and can run threads. This Mac is the **local environment**;
others are **remote environments**, added over SSH or by a remote link. Mainly an environment is extra compute: a
thread of a project on this Mac can run its turns there, on a mirror of the project, and the changed files come back
(the thread **runs on** that environment). A remote environment's own projects, with their threads, terminals and
files, can show here too. Not a **Paired device**: a phone drives environments, it never is one.

**Connection**: a signed-in outside service (GitHub, Linear, Slack) that Mood Code itself can read, listed in Settings →
**Services**. Its key belongs to Mood Code and reaches no agent. Not an agent's MCP server, and not a **Paired device**
or an **Environment**, although they share the settings group Connections. Avoid: connector, integration.

**Phone app**: Mood Code on an iPhone or Android phone. Once paired, it lists and drives the desktop's threads,
terminals and project files, and shows the desktop's **Inbox** and **Automations** as tabs. "Native" names only its
folder and package, and "mobile app" is not a term.

**Pairing**: adding a paired device: the phone scans a single-use QR code from Settings → Devices (valid 5 minutes),
or another desktop enters the single-use **pairing code** from Pair a desktop, and the user allows it after checking
that both screens show the same fingerprint.

**Formatter**: a tool that rewrites a file's layout on save or on Format Document. Each **language plugin** has one;
a project's own formatter (its Prettier or Biome) wins over it.

**Custom formatter**: a formatter the user adds for file types Mood Code doesn't cover, or to replace a language
plugin's; it applies in every project and wins over the plugin's formatter, not over a project's own. Listed under
Custom on the Plugins page.

**Language plugin**: everything Mood Code runs for one language, installed from the Plugins **page**: a **formatter**,
a **language server** and a **linter**. Install asks which tools to include; one left out is never installed or run.
Avoid: extension, language pack.

**Language server**: a program that tells the editor about code in one language (types and docs on hover, errors, Go
to Definition) over the Language Server Protocol. One runs per project and language while a file of it is open.

**Linter**: a tool that reports likely mistakes and style problems as warnings in the code, labelled with its name,
for example "(golangci-lint)". Some run as a language server, others run on save.

**Downloaded tool**: a tool of a plugin that Mood Code fetches itself from the tool's official release, pinned and
checked by checksum, into `<data dir>/plugins/<plugin>/`. Removing the plugin deletes it.

**Toolchain tool**: a tool of a plugin installed with the language's own installer (`go install`, `rustup`, `dotnet
tool`, `gem`), whose exact commands Mood Code runs in a visible terminal tab after a confirm. It belongs to the user
and stays when the plugin is removed.

**Icon theme**: the set of file and folder icons used in the file tree, editor tabs, quick open and file chips.
Material is built in; others (Catppuccin Icons, Symbols, vscode-icons) are plugins. Avoid: file icon pack.

**Skill**: a folder with a `SKILL.md` (front matter `name` and `description`) of instructions an agent loads when a
task calls for it. A skill linked into several agents' folders is one skill; two real folders with one name are two
copies.

**Skills page**: the old name of Agent Hub's Skills section; see **Agent Hub**.

**Agent Hub**: the **page** with every skill, **instruction file**, **hook**, config file and **MCP server** the agent
CLIs on this Mac read, each editable in one editor. It replaces the Skills page. Avoid: agent settings, config manager.

**Agent Sync**: Agent Hub's Overview section. It checks that every agent uses the **shared folder** and proposes fixes
that write nothing until approved. Avoid: sync, doctor.

**Shared folder**: `~/.agents`, the one place shared skills, `main.md`, hook scripts and `mcp.json` live. Avoid: global
folder.

**Instruction file**: a Markdown file an agent reads at the start of every chat (`CLAUDE.md`, `AGENTS.md`,
`GEMINI.md`, the shared `main.md`). Avoid: MD, rules file, memory file.

**Hook**: a command an agent runs on an event (before a prompt, after a tool call, when a turn ends). Avoid: trigger,
callback.

**MCP server**: a tool server an agent connects to, listed in its config file. Avoid: connector, MCP tool.

**Skill folder**: one folder Mood Code scans for skills, such as `~/.agents/skills` or `<project>/.claude/skills`. The
folder decides which agents see its skills (`.agents` is shared by Codex, Cursor and OpenCode). Avoid: source, skill
source.

**Home skill**: a skill in a home-folder skill folder, so every project sees it. Install from link puts one in
`~/.agents/skills` with a link from `~/.claude/skills`. Avoid: global skill, user skill.

**Project skill**: a skill in one project's folder (`.agents/skills`, `.claude/skills`), seen only by that project's
threads. Avoid: workspace skill, repo skill.

**Plugin skill**: a skill that comes inside an installed agent plugin; read-only, since a plugin update would bring it
back. Avoid: extension skill.

**Bundled skill**: a skill that ships inside an agent CLI itself (Codex's `~/.codex/skills/.system`); not listed.
Avoid: built-in skill, system skill.

**Plugin**: something the user installs or removes on the Plugins page: a **language plugin** (a language's formatter,
plus its errors and warnings in the editor) or an **icon theme** (file and folder icons; Material is built in). Not an
agent plugin, which belongs to a provider. One the user adds from a folder or a Git link is listed under **Your
plugins**. Avoid: extension, add-on.

**Folder plugin**: a **plugin** read from the user's own folder instead of a copy, so saving a file reloads it.

**Plugin tool**: a page a **plugin** adds as a tab in the right sidebar. In the UI: tool. Avoid: panel, widget.
