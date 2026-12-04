# Glossary

**Project**: a folder on disk the user added. Has a name, an optional image and a pinned flag.

**No-project session**: a session not tied to a project; it works in its own scratch folder.

**Provider**: an agent CLI the app drives: Claude (Claude Code) or Codex.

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

**Settled**: a session the user marked as done; kept, but listed apart from active sessions.

**Usage**: how much of an account's rate-limit windows (5-hour session, weekly, weekly per model) is left, and when
each resets.
