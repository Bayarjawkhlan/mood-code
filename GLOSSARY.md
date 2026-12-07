# Glossary

**Project**: a folder on disk the user added. Has a name, a short name (one to three letters, from the name unless
set), a colour from a palette of twelve, an image or chosen icon, a pinned flag and optional new session defaults
(model, effort and access level), all set in Settings → Projects. Its image is the favicon, app icon or logo found in
the folder when it was added; without an image or icon, its tile shows the short name on its colour.

**Archived project**: a project hidden from the project pickers and the session list filter; its sessions are kept.
Restored from the Archived group in Settings → Projects.

**No-project session**: a session not tied to a project; it works in its own scratch folder.

**Provider**: an agent CLI the app drives: Claude (Claude Code), Codex (GPT), OpenCode, Gemini (Gemini CLI) or
Muse Code. A configured copy of one (its own config folder, path, models) is a **provider instance**.

**Account**: one signed-in identity of a provider, tied to that provider's config folder. A provider can have several
accounts; usage limits are per account.

**Session**: one conversation with one provider, shown as a row in the session list. It belongs to a project or is a
no-project session.

**Turn**: one prompt from the user and everything the agent does in reply until it finishes, fails or is stopped.

**Queue** (waiting list): prompts the user sent while a turn was running; they are sent one by one as turns end.

**Sub-session**: a conversation inside a session with its own page. Either a **subagent run** (the agent delegated
work to a subagent) or a **side chat** (`/btw`: a question asked without interrupting the main conversation).

**Fork**: a new session that starts with a copy of another session's history, whole or up to a chosen message.

**Rewind**: cutting a session's history back to before a chosen prompt, optionally undoing the agent's file edits
since then.

**Snoozed**: a session hidden from the list until a chosen time.

**Settled**: a session the user marked as done, or that auto-settle found idle for the set number of days; kept, but
listed apart from active sessions.

**Pinned session**: a session the user keeps first in the session list, above the other active sessions. Settling,
snoozing or archiving it takes the pin away; auto-settle leaves it alone.

**Archived session**: a session the user hid from the session list without deleting it; its history is kept. Unlike a
settled session it is not listed at all, only in Settings → Archive, where it is restored or deleted.

**Usage**: how much of an account's rate-limit windows (5-hour session, weekly, weekly per model) is left, and when
each resets.

**Usage limit stop**: a turn that ended because its account used up a usage window. The session shows when the limit
resets and, if the user wants, resumes on its own a minute after.

**Snooze option**: one choice in the snooze menus, a duration ("In 3 hours") or a day and time ("Tomorrow 09:00"),
set in Settings → Sessions.

**Active project**: the project of whatever the user focused last: a session view or the project picker in the
right sidebar. The right sidebar, the terminal and the new-session palette start from it. A no-project session makes
its scratch folder the active location.

**Access level**: how much a session's agent may do without asking. **Supervised** asks before commands and file
changes; **Auto-accept edits** applies edits and asks before anything else; **Auto** lets providers that support it
approve routine actions and asks for the rest; **Full access** never asks. Set per session.

**Approval**: a question the agent asks before a tool runs, answered with allow once, allow for this session, or deny.

**Project script**: a named command saved for one project (for example `pnpm dev`), run from the Scripts tab or its
shortcut in a terminal tab of its own.

**Command history**: the commands run in Mood Code's terminals, kept per project; a command run inside one project is
only suggested in that project. Outside any project, history is kept per folder.

**Split**: one of up to three session views shown side by side. Clicking a session shows it in the split focused
last.

**Editor group**: one side of the editor panel, with its own row of tabs; the editor has one or two. Not a split:
splits hold sessions, editor groups hold files.

**Schedule**: saved instructions an agent runs on its own at set times (or by hand) in a chosen folder. It has a chat
for improving its instructions and a history of runs.

**Schedule run**: one session started by a schedule; listed in the schedule's history and in the session list.

**Memory vault**: small Markdown notes Mood Code keeps about the user and each project (`~/.mood-code/vault/`), listed
by label in index files; sessions get the labels and read whole notes only when needed.

**Memory curator**: the cheap model run that decides, strictly, what from an idle session is worth keeping in the
memory vault, and where.

**Source control provider**: a code host Mood Code drives through its command-line tool: GitHub (`gh`), GitLab
(`glab`), Forgejo / Gitea (`fj`) or Azure DevOps (`az`). Each is switched on or off in Settings → Source control;
switching on a missing one installs its tool first. Not to be confused with an agent **Provider**.

**Git tool**: the `git` program Mood Code runs. It is **missing** when it is not found, when macOS has only the stub
that needs the Command Line Tools, or when it fails to start; git features are then off and the Git tab offers to
install it.

**Simulator**: an iOS simulator (Xcode's `simctl`) or an Android virtual device (the SDK's `emulator`) that Mood Code
lists in Settings → Simulators and opens in its own window, Simulator.app's or the emulator's, never in Mood Code's.
Not a **Device**: that word is kept for pairing a real phone.

**Formatter**: a tool that rewrites a file's layout on save or on Format Document. Each language has one built-in
formatter; a project's own formatter (its Prettier or Biome) wins over it.

**Custom formatter**: a formatter the user adds for file types Mood Code doesn't cover, or to replace the built-in one;
it applies in every project and wins over the built-in formatter, not over a project's own.
