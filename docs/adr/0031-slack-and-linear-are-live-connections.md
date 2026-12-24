# 0031. Slack and Linear are live connections of the desktop app

- Date: 2026-12-24
- Status: Accepted
- Extends: [ADR 0024](0024-github-channel-polls-through-gh.md)

## Context

Spec [_root/0095](../specs/_root/0095-connections-job-kinds-onboarding-voice.md) part E lets bots start from Linear and
Slack. Both need a key, which GitHub did not, because `gh` holds that one. Mood Code still has no server, so Slack
cannot call it. A message in Slack or a comment in Linear is written by somebody else and can end in a commit on the
owner's computer. Open were: how the events arrive, where the keys live, who may ask, and who pushes.

## Decision

- **Slack** uses Socket Mode: `apps.connections.open` and one outgoing websocket for the workspace. Every envelope is
  acknowledged before anything is done with it. The app is made from a manifest that asks for the seven scopes in use
  and the event `app_mention`. After a break the allowed channels are read back, at most 24 hours.
- **Linear** is polled every 60 seconds with a personal API key, only while a trigger needs it, with a cursor for each
  trigger. For a label the issue's history says who added it. When it names nobody, nothing starts.
- **The keys** are kept by Rust like the pairing keys, and no agent, log or export gets one. An agent also gets no tool
  that reads Slack or Linear.
- **Who may ask** is decided in Rust before a prompt exists, by the stable id of the Linear or Slack user. Names are
  only shown. The run gets the lowest of the person's level, the trigger's level and the bot's level for others. The
  rest of the gate is that of ADR 0024: dropped events are logged without their text, and outside text is marked as data.
- **Handled events** are written to `bot-services.json` before a run starts. A request has one answer, also after a
  failure, posted where the request came from. An answer that did not get through is tried again for a day. Linear takes
  an id for the comment, so that is safe. Slack does not, so there it is tried again only when the error proves that
  nothing was posted, and otherwise the thread says that the answer may be missing.
- **Mood Code pushes, the agent does not.** After a finished run it commits what is left when the bot commits its work,
  and opens a draft pull request when the trigger says so. It never forces, merges or touches the default branch.
- **Only what was noted before the run is believed.** The agent can write to the worktree and into the project's Git
  folder. So when the worktree is made, Mood Code notes in its own data folder where the worktree and its Git folder
  are, the start commit, every branch and tip there is, the ignored files it copied in, and a short list of settings
  that cannot name a program (line endings, file modes, name and email).
- **Git runs without the project's settings.** Files are read and commits are made in a fresh repository in a temp folder
  that borrows the project's objects and knows only the settings from the note. So no hook, filter, `core.fsmonitor`,
  diff or merge driver, signing program or `include` can take effect, and a new one in a later Git cannot either. The
  project's own repository is used only to read and move branches, with hooks turned off, the one kind of program that
  can run there. A file that needs a filter, such as Git LFS, is not committed, and the thread says so.
- **A push holds only the run's own work.** Mood Code asks the GitHub address that was pinned when the owner turned the
  switch on for its tips. Every commit beyond them has to be made between the start and the end of the run and be on no
  other branch. When the start commit itself is not on GitHub, nothing is pushed. A branch that was there before the
  run is refused. File names, added lines and commit messages are checked for passwords and keys.
- **What GitHub acts on by itself is pushed by the owner.** A branch that changes `.github/workflows/`,
  `.github/actions/`, any `action.yml` or anything else under `.github/` besides Markdown, `CODEOWNERS`, `FUNDING.yml`
  and the templates for issues and pull requests stays in the worktree, and the thread asks the owner to push it.
- **Commits that are taken back** when a bot does not commit its work are only those of the run, and they stay under
  `refs/mood-code/taken-back/`. When Mood Code cannot tell, it leaves them and says so.
- **A bot's pull request starts nothing.** Events of a pull request or a branch that Mood Code pushed for a bot are
  ignored, for bots and automations. The text of the pull request has a mark, and because that can be edited away the
  branch and the number are kept in `bot-pull-requests.json` too. A comment somebody writes there still counts.

## Why

- Socket Mode is the only way to hear Slack without a public address, and the app belongs to the owner's workspace.
- Polling matches the GitHub channel. Linear's webhooks need a public address too.
- A display name can be copied by anyone in the workspace, an id cannot.
- A workflow in a pushed branch runs with the repository's secrets before anybody has looked at it.
- The path that pushes a job's branch trusts the project's own Git settings. That is right for the owner's jobs and
  wrong for work a stranger's message started.

## Cost

- The setup has two tokens and three steps in Slack.
- Nothing is heard while the computer sleeps, and what is older than 24 hours is lost. A mention from that time inside an
  old thread the bot never took part in is not found.
- Linear comments are posted as the owner. They name the bot and carry a marker, and their ids are remembered.
- The push reads no Git settings of the owner: only github.com works, commits made by Mood Code are not signed, and a
  run that changes a Git LFS file is left to the owner.
- A person who commits in the bot's worktree while it runs, with the owner's Git name, looks like the bot. Their commits
  can be pushed or taken back with the rest. The kept reference brings them back.
- A bot that cherry-picks an older commit is not pushed, because the commit was written before the run.
- An older version keeps the bot when it saves `bots.json`, but drops what it does not know: Linear and Slack triggers,
  the people of Linear and Slack on Who can ask, and where a trigger opens pull requests. Those have to be set again,
  and until then the bot does less. That a bot does not commit its work is kept in `bots-without-commits.json`, because
  a missing value there means that it does.
